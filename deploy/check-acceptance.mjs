/* End-to-end acceptance scenario.

   A business owner asks Avenoris to check business information, prepare a
   customer reply and create a follow-up appointment. External email and
   calendar providers are mocked locally; the Avenoris Worker, D1 schema,
   orchestrator, tool boundary, approval tasks and execution history are real.

   A second scenario forces a provider failure after approval and checks that
   the run closes as failed without claiming the appointment was created. */

import { readFileSync } from "node:fs";
import worker from "./worker.js";
import { LocalD1 } from "./tenant/local-d1.mjs";
import { TenantStore } from "./tenant/store.js";
import { PlatformStore } from "./tenant/platform-store.js";
import { hashPassword, randomToken, SESSION_TTL_SECONDS, sha256 } from "./tenant/auth.js";
import { connectWithCredentials } from "./tenant/integrations.js";
import { sealJson } from "./tenant/crypto.js";
import { executeTool } from "./tenant/tools.js";

const migrations = [
  "0001_multitenant.sql",
  "0002_onboarding.sql",
  "0003_business_memory.sql",
  "0004_workflow_runs.sql",
  "0005_legacy_knowledge_permissions.sql",
  "0006_orchestrator.sql",
  "0007_platform.sql",
  "0008_agent_policy.sql",
  "0009_execution.sql",
  "0010_agent_center.sql",
  "0011_agent_daily_usage.sql",
  "0021_ai_budget.sql", "0022_ai_minute_budget.sql",
  "0025_tenant_oauth_apps.sql",
  "0026_oauth_state_binding.sql",
  "0027_sheet_write_requests.sql",
  "0028_integration_revocation_status.sql",
];
const d1 = new LocalD1();
for (const file of migrations) {
  d1.exec(readFileSync(new URL(`./db/migrations/${file}`, import.meta.url), "utf8"));
}
d1.exec("PRAGMA foreign_keys = ON");
const store = new TenantStore(d1);
const platformStore = new PlatformStore(d1);
const appOrigin = "https://acceptance.avenoris.test";
const env = {
  DB: d1,
  APP_ORIGIN: appOrigin,
  EXECUTION_MODE: "inline",
  CLOUDFLARE_ACCOUNT_ID: "acceptance-account",
  CLOUDFLARE_AI_TOKEN: "acceptance-provider-token",
  INTEGRATION_ENCRYPTION_KEY: Buffer.alloc(32, 11).toString("base64"),
  AI_DISABLED_AGENTS: "",
};

let passed = 0;
function assert(condition, label) {
  if (!condition) throw new Error(`FAIL: ${label}`);
  passed += 1;
  console.log(`ok ${passed} - ${label}`);
}

let sequence = 0;
async function request(path, { method = "GET", body, cookie, csrf } = {}) {
  const headers = {
    origin: appOrigin,
    "cf-connecting-ip": `acceptance-${++sequence}`,
  };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (cookie) headers.cookie = cookie;
  if (csrf) headers["x-csrf-token"] = csrf;
  const response = await worker.fetch(
    new Request(`${appOrigin}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    env,
  );
  const type = response.headers.get("content-type") || "";
  return {
    response,
    payload: type.includes("application/json") ? await response.json() : await response.text(),
  };
}

const password = "Avenoris-Acceptance-Passphrase-2026!";
async function seedTenant({ email, name, businessName, industry }) {
  const userId = crypto.randomUUID();
  const businessId = crypto.randomUUID();
  const token = randomToken(32);
  const csrf = randomToken(32);
  const now = new Date().toISOString();
  await store.createAccount({
    userId,
    email,
    displayName: name,
    passwordHash: await hashPassword(password),
    businessId,
    businessName,
    businessSlug: `${businessName.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 36)}-${businessId.slice(0, 6)}`,
    industry,
    membershipId: crypto.randomUUID(),
    now,
    tokenHash: await sha256(token),
    csrfToken: csrf,
    expiresAt: new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString(),
    agentIds: Array.from({ length: 7 }, () => crypto.randomUUID()),
  });
  return {
    userId,
    businessId,
    cookie: `__Host-avenoris_session=${token}`,
    csrf,
  };
}

const tenant = await seedTenant({
  email: "owner@acceptance.test",
  name: "Acceptance Owner",
  businessName: "Noordhaven Studio",
  industry: "Professional Services",
});
const otherTenant = await seedTenant({
  email: "other@acceptance.test",
  name: "Other Owner",
  businessName: "Other Studio",
  industry: "E-commerce",
});

await d1
  .prepare(
    `INSERT INTO business_memory (id, business_id, title, content, kind, pinned, source, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'fact', 1, 'manual', ?, ?, ?)`,
  )
  .bind(
    crypto.randomUUID(),
    tenant.businessId,
    "Opening hours and appointments",
    "Opening hours: Monday to Friday 09:00-17:00. Appointments are confirmed by email.",
    tenant.userId,
    new Date().toISOString(),
    new Date().toISOString(),
  )
  .run();

await connectWithCredentials({
  platformStore,
  env,
  businessId: tenant.businessId,
  userId: tenant.userId,
  provider: "email_resend",
  credentials: { apiKey: "re_acceptance_key", fromAddress: "hello@noordhaven.test" },
  now: new Date().toISOString(),
});
await platformStore.upsertIntegration({
  id: crypto.randomUUID(),
  businessId: tenant.businessId,
  provider: "google_calendar",
  status: "connected",
  config: { calendar: "primary" },
  credentialsEnc: await sealJson(env, {
    accessToken: "calendar-acceptance-token",
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    scopes: ["https://www.googleapis.com/auth/calendar.events"],
  }),
  scopes: ["https://www.googleapis.com/auth/calendar.events"],
  connectedBy: tenant.userId,
  health: { verified: true, note: "Mock calendar connected for acceptance." },
  lastCheckedAt: new Date().toISOString(),
  now: new Date().toISOString(),
});

let sentEmails = 0;
let createdEvents = 0;
let emailFailure = false;
let calendarBusy = false;
const providerCalls = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const textUrl = String(url);
  const body = (() => {
    try {
      return JSON.parse(init.body || "{}");
    } catch {
      return {};
    }
  })();
  if (textUrl.includes("api.resend.com/domains")) {
    return Response.json({ data: [] });
  }
  if (textUrl.includes("api.resend.com/emails")) {
    if (emailFailure) return Response.json({ message: "provider down" }, { status: 500 });
    sentEmails += 1;
    return Response.json({ id: `mail-${sentEmails}` });
  }
  if (textUrl.includes("www.googleapis.com/calendar/v3/calendars/primary/events")) {
    if ((init.method || "GET") === "GET") {
      return Response.json({
        items: calendarBusy
          ? [
              {
                id: "busy-event-1",
                summary: "Existing booking",
                start: { dateTime: "2026-12-18T10:00:00+01:00" },
                end: { dateTime: "2026-12-18T10:30:00+01:00" },
                status: "confirmed",
              },
            ]
          : [],
      });
    }
    createdEvents += 1;
    return Response.json({ id: `event-${createdEvents}` });
  }
  const userContent =
    body.messages?.find((message) => message.role === "user")?.content || "";
  providerCalls.push({ userContent, system: body.messages?.[0]?.content || "" });
  if (userContent.includes("Create a delegated execution plan")) {
    return Response.json({
      choices: [
        {
          message: {
            content: JSON.stringify({
              summary:
                "Check opening hours, prepare a customer reply and add a follow-up appointment.",
              steps: [
                {
                  agentKey: "research",
                  title: "Check business information",
                  instruction: "Read the stored opening hours and appointment policy.",
                  dependsOn: [],
                  tool: { name: "business.search", input: { query: "Opening hours" } },
                },
                {
                  agentKey: "support",
                  title: "Prepare the customer reply",
                  instruction:
                    "Draft a concise reply to the customer with the opening hours and appointment confirmation.",
                  dependsOn: [0],
                  tool: {
                    name: "email.send",
                    input: {
                      to: "customer@example.test",
                      subject: "Your appointment request",
                      text: "Thank you. We are open Monday to Friday, 09:00-17:00, and will confirm your appointment by email.",
                    },
                  },
                },
                {
                  agentKey: "scheduling",
                  title: "Create the follow-up appointment",
                  instruction: "Create the follow-up appointment on the connected calendar.",
                  dependsOn: [1],
                  tool: {
                    name: "calendar.create_event",
                    input: {
                      summary: "Customer follow-up",
                      start: "2026-12-08T10:00:00Z",
                      end: "2026-12-08T10:30:00Z",
                      description: "Follow-up after the customer inquiry.",
                    },
                  },
                },
              ],
            }),
          },
        },
      ],
    });
  }
  if (userContent.includes("Verify whether")) {
    return Response.json({
      choices: [
        {
          message: {
            content: JSON.stringify({
              pass: true,
              summary: "The reply and appointment were prepared from stored business information.",
              issues: [],
            }),
          },
        },
      ],
    });
  }
  if (emailFailure) return Response.json({ error: "provider down" }, { status: 500 });
  return Response.json({
    choices: [
      {
        message: {
          content: userContent.includes("Create the follow-up appointment")
            ? "Prepared the appointment details for approval."
            : "Prepared the customer reply from the stored opening hours.",
        },
      },
    ],
    usage: { prompt_tokens: 40, completion_tokens: 12, total_tokens: 52 },
  });
};

const availabilityInput = {
  start: "2026-12-18T10:00:00+01:00",
  end: "2026-12-18T10:30:00+01:00",
};
const freeSlot = await executeTool({
  platformStore,
  env,
  businessId: tenant.businessId,
  userId: tenant.userId,
  agentKey: "scheduling",
  toolName: "calendar.check_availability",
  input: availabilityInput,
});
assert(freeSlot.status === "completed", "scheduling can run a read-only availability check");
assert(
  freeSlot.output.available === true && freeSlot.output.conflicts === 0,
  "an empty slot is reported as available from the mocked calendar",
);
calendarBusy = true;
const busySlot = await executeTool({
  platformStore,
  env,
  businessId: tenant.businessId,
  userId: tenant.userId,
  agentKey: "scheduling",
  toolName: "calendar.check_availability",
  input: availabilityInput,
});
assert(
  busySlot.output.available === false && busySlot.output.conflicts === 1,
  "an overlapping event is reported as unavailable",
);
calendarBusy = false;
let invalidWindow = null;
try {
  await executeTool({
    platformStore,
    env,
    businessId: tenant.businessId,
    userId: tenant.userId,
    agentKey: "scheduling",
    toolName: "calendar.check_availability",
    input: { start: "not-a-date", end: "also-not-a-date" },
  });
} catch (error) {
  invalidWindow = error;
}
assert(invalidWindow?.code === "TOOL_INPUT_REQUIRED", "invalid availability windows are rejected");
let foreignAvailability = null;
try {
  await executeTool({
    platformStore,
    env,
    businessId: otherTenant.businessId,
    userId: otherTenant.userId,
    agentKey: "scheduling",
    toolName: "calendar.check_availability",
    input: availabilityInput,
  });
} catch (error) {
  foreignAvailability = error;
}
assert(
  foreignAvailability?.code === "INTEGRATION_NOT_CONNECTED",
  "another tenant cannot use the calendar connection",
);
const readApprovals = await d1
  .prepare("SELECT COUNT(*) AS count FROM tasks WHERE business_id = ? AND status = 'needs_approval'")
  .bind(tenant.businessId)
  .first();
assert(Number(readApprovals.count) === 0, "a read-only availability check creates no approval task");

const started = await request("/api/business/orchestrations", {
  method: "POST",
  cookie: tenant.cookie,
  csrf: tenant.csrf,
  body: {
    goal: "Check our business information, prepare a response to a customer inquiry, and create a follow-up appointment.",
  },
});
assert(started.response.status === 201, "the business owner starts the acceptance goal");
const run = started.payload.run;
assert(run.steps.length === 3, "the planner creates the three required steps");
assert(
  run.steps.map((step) => step.agentKey).join(",") === "research,support,scheduling",
  "the plan assigns research, support and scheduling",
);
assert(run.steps[0].tool?.status === "completed", "business information is retrieved before drafting");
assert(
  run.steps[0].tool?.result?.includes("09:00-17:00"),
  "the stored business knowledge is the retrieved result",
);
assert(
  providerCalls.some((call) => call.userContent.includes("09:00-17:00")),
  "the retrieved business knowledge reaches the drafting specialist",
);
assert(run.status === "needs_approval", "the plan pauses before external communication");
assert(sentEmails === 0 && createdEvents === 0, "no external action happens before approval");
assert(
  run.steps[1].tool?.status === "pending_approval",
  "the reply is parked behind an approval task",
);

const approvedReply = await request(
  `/api/business/tasks/${run.steps[1].tool.approvalTaskId}/decision`,
  {
    method: "POST",
    cookie: tenant.cookie,
    csrf: tenant.csrf,
    body: { decision: "approve" },
  },
);
assert(approvedReply.response.status === 200, "the owner approves the customer reply");
assert(approvedReply.payload.tool?.status === "completed", "the approved reply is sent once");
assert(sentEmails === 1, "exactly one email reaches the mocked provider");
const afterReply = await request(`/api/business/orchestrations/${run.id}`, {
  cookie: tenant.cookie,
});
assert(afterReply.payload.run.status === "needs_approval", "the plan pauses again before the appointment");
assert(
  afterReply.payload.run.steps[2].tool?.status === "pending_approval",
  "the appointment is parked behind its own approval",
);
assert(createdEvents === 0, "the appointment is not created before approval");

const approvedEvent = await request(
  `/api/business/tasks/${afterReply.payload.run.steps[2].tool.approvalTaskId}/decision`,
  {
    method: "POST",
    cookie: tenant.cookie,
    csrf: tenant.csrf,
    body: { decision: "approve" },
  },
);
assert(approvedEvent.response.status === 200, "the owner approves the appointment");
assert(approvedEvent.payload.tool?.status === "completed", "the appointment is created once");
assert(createdEvents === 1, "exactly one event reaches the mocked calendar");
assert(approvedEvent.payload.orchestration?.status === "completed", "the run completes after the actions");

const detail = await request(`/api/business/orchestrations/${run.id}`, {
  cookie: tenant.cookie,
});
assert(detail.payload.run.status === "completed", "the final run is stored as completed");
assert(detail.payload.run.verification?.pass === true, "the result is independently verified");
assert(
  detail.payload.run.steps.every((step) => step.status === "completed"),
  "all three steps have completed execution history",
);
assert(
  detail.payload.run.steps[1].tool?.executionId && detail.payload.run.steps[2].tool?.executionId,
  "both approved actions have stored tool execution ids",
);
const activity = await request("/api/business/activity", { cookie: tenant.cookie });
assert(
  activity.payload.activity.some((entry) => entry.detail?.includes("Orchestration completed")),
  "the workspace activity feed shows the completed outcome",
);
const otherRead = await request(`/api/business/orchestrations/${run.id}`, {
  cookie: otherTenant.cookie,
});
assert(otherRead.response.status === 404, "another tenant cannot read the workspace result");

// Failure path: a provider error after approval closes the run and never
// records the calendar write as successful.
emailFailure = false;
const failingStart = await request("/api/business/orchestrations", {
  method: "POST",
  cookie: tenant.cookie,
  csrf: tenant.csrf,
  body: {
    goal: "Check our business information, prepare a response to a customer inquiry, and create a follow-up appointment.",
  },
});
assert(failingStart.payload.run.status === "needs_approval", "the failure fixture pauses for approval");
emailFailure = true;
const callsBeforeFailure = sentEmails;
const failedDecision = await request(
  `/api/business/tasks/${failingStart.payload.run.steps[1].tool.approvalTaskId}/decision`,
  {
    method: "POST",
    cookie: tenant.cookie,
    csrf: tenant.csrf,
    body: { decision: "approve" },
  },
);
assert(failedDecision.payload.tool?.status === "failed", "a failed external tool is reported as failed");
const failedRun = await store.getOrchestratorRun(tenant.businessId, failingStart.payload.run.id);
assert(failedRun.status === "failed", "the plan closes as failed after a tool failure");
assert(sentEmails === callsBeforeFailure, "the failed call did not claim a send");
assert(
  store.getOrchestratorRun(tenant.businessId, failingStart.payload.run.id) !== null,
  "failed execution history is preserved",
);
const failedDetail = await request(`/api/business/orchestrations/${failingStart.payload.run.id}`, {
  cookie: tenant.cookie,
});
assert(
  failedDetail.payload.run.steps[2].status !== "completed" &&
    !failedDetail.payload.run.output?.includes("appointment was created"),
  "a failed dependency stops later work and does not claim success",
);

globalThis.fetch = realFetch;
console.log(
  `\n${passed} acceptance checks passed. Email and calendar providers were mocked; D1, the Worker, tool policy, approvals and execution history were real.`,
);
