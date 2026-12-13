/* Noordside Barber end-to-end acceptance simulation.

   This is a test harness, not a product surface. It starts the real Worker
   against an isolated in-memory D1 database and follows one fictional customer
   from public request to invited workspace, configured automation, owner
   approval, simulated booking confirmation and tenant-isolation checks.

   External boundaries are mocked in process:
   - the AI provider (Groq Free in the real environment; no real key is used)
   - Google Calendar (availability read and event create)
   - Resend (confirmation email)
   - n8n (HTTPS public API)
   No request leaves this process. No real customer or external action exists.
*/
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import worker from "./worker.js";
import { LocalD1 } from "./tenant/local-d1.mjs";
import { TenantStore } from "./tenant/store.js";
import { PlatformStore } from "./tenant/platform-store.js";
import { connectWithCredentials } from "./tenant/integrations.js";
import { sealJson } from "./tenant/crypto.js";
import { notify, platformOwnerBusinessId } from "./tenant/push.js";

const appOrigin = "https://noordside.acceptance.test";
const setupToken = "local-noordside-setup-token";
const ownerPassword = "Noordside-Owner-Pass-2026!";
const customerPassword = "Noordside-Customer-Pass-2026!";
const n8nBaseUrl = "https://n8n.noordside.test";
const n8nApiKey = "n8n-noordside-acceptance-key";

const migrationsDir = new URL("./db/migrations/", import.meta.url);
const d1 = new LocalD1();
for (const file of readdirSync(migrationsDir).filter((name) => name.endsWith(".sql")).sort()) {
  d1.exec(readFileSync(new URL(file, migrationsDir), "utf8"));
}
d1.exec("PRAGMA foreign_keys = ON");
const store = new TenantStore(d1);
const platformStore = new PlatformStore(d1);
const env = {
  DB: d1,
  APP_ORIGIN: appOrigin,
  EXECUTION_MODE: "inline",
  SETUP_TOKEN: setupToken,
  INTEGRATION_ENCRYPTION_KEY: Buffer.alloc(32, 13).toString("base64"),
  CLOUDFLARE_ACCOUNT_ID: "noordside-acceptance-account",
  CLOUDFLARE_AI_TOKEN: "noordside-acceptance-ai-token",
  AI_PROVIDER: "groq",
  AI_AGENT_PROVIDER: "groq",
  GROQ_API_KEY: "gsk_noordside_acceptance_mock_key",
  AI_DISABLED_AGENTS: "",
  AI_CACHE_TTL_SECONDS: "0",
  CALENDAR_TIMEZONE: "Europe/Amsterdam",
};

let passed = 0;
let failed = 0;
const evidence = {
  startedAt: new Date().toISOString(),
  customer: "Noordside Barber",
  checks: [],
  notes: [],
};
function check(condition, label, detail = "") {
  if (condition) {
    passed += 1;
    console.log(`ok ${passed} - ${label}`);
    evidence.checks.push({ label, result: "pass" });
    return true;
  }
  failed += 1;
  console.error(`FAIL - ${label}${detail ? ` (${detail})` : ""}`);
  evidence.checks.push({ label, result: "fail", detail });
  return false;
}
function step(title, data = {}) {
  console.log(`\n## ${title}`);
  evidence.notes.push({ title, ...data });
}

let sequence = 0;
async function request(path, { method = "GET", body, session, origin = appOrigin, headers: extraHeaders } = {}) {
  const headers = { origin, "cf-connecting-ip": `noordside-${++sequence}` };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (session?.cookie) headers.cookie = session.cookie;
  if (session?.csrf && method !== "GET") headers["x-csrf-token"] = session.csrf;
  Object.assign(headers, extraHeaders || {});
  const response = await worker.fetch(
    new Request(`${appOrigin}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    env,
  );
  const text = await response.text();
  let payload = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = { raw: text };
  }
  return {
    status: response.status,
    payload,
    setCookie: response.headers.get("set-cookie"),
    location: response.headers.get("location"),
  };
}
function cookieFor(setCookie) {
  return setCookie?.split(";")[0] || "";
}
function sessionFrom(result) {
  return { cookie: cookieFor(result.setCookie), csrf: result.payload?.csrfToken || "" };
}

/* --------------------------------------------------------------- mocks */

const mock = {
  providerCalls: 0,
  providerBodies: [],
  sentEmails: 0,
  emailFailure: false,
  calendarBusy: false,
  calendarCreateFailure: false,
  calendarReads: 0,
  calendarCreateAttempts: 0,
  createdEvents: 0,
  n8nCalls: [],
  n8nRunFailure: false,
  n8nRunCount: 0,
};
const scenarios = [
  "normal",
  "missing",
  "unavailable",
  "reject",
  "failure",
];
let activeScenario = "normal";

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function planningJson(scenario) {
  const base = {
    normal: {
      summary: "Validate the booking request, check availability, prepare the proposal and confirm only after owner approval.",
      steps: [
        {
          agentKey: "assistant",
          title: "Validate the booking request",
          instruction:
            "Read the inbound request and the stored policy. Record the customer name, requested service, date and time. Return validation notes only. Do not book yet.",
          dependsOn: [],
          tool: { name: "business.search", input: { query: "booking policy opening hours services" } },
        },
        {
          agentKey: "research",
          title: "Identify missing information and booking requirements",
          instruction:
            "Compare the request with the booking policy. List any missing information and the checks needed before a booking can be proposed.",
          dependsOn: [0],
        },
        {
          agentKey: "scheduling",
          title: "Check the requested slot",
          instruction:
            "Check the requested calendar slot and report whether it is available. Do not create or hold an appointment.",
          dependsOn: [1],
          tool: {
            name: "calendar.check_availability",
            input: { start: "2026-12-18T10:00:00+01:00", end: "2026-12-18T10:30:00+01:00" },
          },
        },
        {
          agentKey: "sales",
          title: "Prepare the booking proposal",
          instruction:
            "Prepare a clear proposal from the validated request and the availability result. End with the next human decision needed.",
          dependsOn: [2],
        },
        {
          agentKey: "scheduling",
          title: "Create the approved booking",
          instruction:
            "Create the appointment only after the owner approves this proposal. Use the requested service, date, time and customer.",
          dependsOn: [3],
          tool: {
            name: "calendar.create_event",
            input: {
              summary: "Skin fade — Noord de Vries",
              start: "2026-12-18T10:00:00+01:00",
              end: "2026-12-18T10:30:00+01:00",
              description: "Noordside Barber test booking for a skin fade. Synthetic acceptance customer.",
            },
          },
        },
        {
          agentKey: "support",
          title: "Send the approved confirmation",
          instruction:
            "After the booking exists, prepare and send the customer confirmation email. Do not claim a booking that was not created.",
          dependsOn: [4],
          tool: {
            name: "email.send",
            input: {
              to: "client@example.test",
              subject: "Your Noordside Barber appointment is confirmed",
              text: "Hello Noord, your skin fade is confirmed for 18 December at 10:00. Reference: BK-NOORDSIDE-001.",
            },
          },
        },
      ],
    },
    missing: {
      summary: "Collect the missing preferred date and time before any booking work.",
      steps: [
        {
          agentKey: "assistant",
          title: "Read the incomplete booking request",
          instruction:
            "Read the booking request and the booking policy. Determine which required fields are missing. Do not book yet.",
          dependsOn: [],
          tool: { name: "business.search", input: { query: "booking policy required fields" } },
        },
        {
          agentKey: "research",
          title: "Identify the missing information",
          instruction:
            "List exactly which information the customer must provide before Avenoris can check availability or propose a booking.",
          dependsOn: [0],
        },
        {
          agentKey: "sales",
          title: "Prepare the information request",
          instruction:
            "Draft a short internal note with the missing-information question for the customer. Do not create an appointment or send anything.",
          dependsOn: [1],
        },
      ],
    },
    unavailable: {
      summary: "Check the requested slot and propose alternatives without booking.",
      steps: [
        {
          agentKey: "assistant",
          title: "Read the booking request",
          instruction:
            "Validate the customer's requested service, date and time against the stored booking policy.",
          dependsOn: [],
          tool: { name: "business.search", input: { query: "booking policy opening hours" } },
        },
        {
          agentKey: "scheduling",
          title: "Check the requested slot",
          instruction:
            "Check the requested slot and report the conflict. Do not create or hold an appointment.",
          dependsOn: [0],
          tool: {
            name: "calendar.check_availability",
            input: { start: "2026-12-18T10:00:00+01:00", end: "2026-12-18T10:30:00+01:00" },
          },
        },
        {
          agentKey: "sales",
          title: "Propose alternative times",
          instruction:
            "Use the availability result to propose two later alternatives. Make clear that no appointment exists and a human decision is still required.",
          dependsOn: [1],
        },
      ],
    },
    reject: {
      summary: "Prepare one booking for the owner decision and stop if it is rejected.",
      steps: [
        {
          agentKey: "assistant",
          title: "Validate the booking request",
          instruction: "Validate the synthetic booking request against the stored policy.",
          dependsOn: [],
          tool: { name: "business.search", input: { query: "booking policy services" } },
        },
        {
          agentKey: "sales",
          title: "Prepare the owner proposal",
          instruction:
            "Prepare the proposal from the request and the stored policy. End with the next human decision.",
          dependsOn: [0],
        },
        {
          agentKey: "scheduling",
          title: "Create the rejected booking candidate",
          instruction: "Create the calendar event only if the owner approves this proposal.",
          dependsOn: [1],
          tool: {
            name: "calendar.create_event",
            input: {
              summary: "Beard trim — Jan de Boer",
              start: "2026-12-19T11:00:00+01:00",
              end: "2026-12-19T11:30:00+01:00",
              description: "Synthetic rejected acceptance proposal.",
            },
          },
        },
        {
          agentKey: "support",
          title: "Prepare the confirmation",
          instruction: "Prepare the customer confirmation email for after an approval. Do not send it before approval.",
          dependsOn: [2],
          tool: {
            name: "email.send",
            input: {
              to: "reject-client@example.test",
              subject: "Your Noordside Barber appointment",
              text: "This message must not be sent when the owner rejects the booking.",
            },
          },
        },
      ],
    },
    failure: {
      summary: "Exercise a calendar failure without creating a duplicate booking.",
      steps: [
        {
          agentKey: "assistant",
          title: "Validate the booking request",
          instruction: "Validate the synthetic booking request against the stored policy.",
          dependsOn: [],
          tool: { name: "business.search", input: { query: "booking policy services" } },
        },
        {
          agentKey: "sales",
          title: "Prepare the owner proposal",
          instruction:
            "Prepare the proposal from the request and the stored policy. End with the next human decision.",
          dependsOn: [0],
        },
        {
          agentKey: "scheduling",
          title: "Create the failing booking candidate",
          instruction: "Create the calendar event only if the owner approves this proposal.",
          dependsOn: [1],
          tool: {
            name: "calendar.create_event",
            input: {
              summary: "Skin fade — Failure Case",
              start: "2026-12-20T12:00:00+01:00",
              end: "2026-12-20T12:30:00+01:00",
              description: "Synthetic provider failure acceptance case.",
            },
          },
        },
        {
          agentKey: "support",
          title: "Prepare the confirmation",
          instruction: "Prepare the customer confirmation email for after an approval. Do not send it before approval.",
          dependsOn: [2],
          tool: {
            name: "email.send",
            input: {
              to: "failure-client@example.test",
              subject: "Your Noordside Barber appointment",
              text: "This message must not be sent when the calendar write fails.",
            },
          },
        },
      ],
    },
  };
  return base[scenario] || base.normal;
}

function plannerResponse(body) {
  const text = JSON.stringify(body || {});
  const plan = planningJson(activeScenario);
  return Response.json({
    choices: [
      {
        message: {
          content: JSON.stringify(plan),
        },
      },
    ],
    usage: { prompt_tokens: 240, completion_tokens: 180, total_tokens: 420 },
  });
}

function stepResponse(body) {
  const text = JSON.stringify(body || {});
  let output = "The step completed from the supplied tenant context.";
  if (/available|availability|slot/i.test(text)) {
    output = mock.calendarBusy
      ? "The requested slot is unavailable. Alternatives: 14:00 and 16:00 on 18 December. No appointment was created; the owner still must approve any booking."
      : "The requested slot is available. The booking remains a proposal until the owner approves it.";
  } else if (/missing|preferred date|required fields/i.test(text)) {
    output = "Missing information: preferred date and time. The request also needs a final service choice. Do not create a booking until the customer replies.";
  } else if (/proposal|prepare the booking/i.test(text)) {
    output = "Proposal prepared: 30-minute skin fade for Noord de Vries on 18 December at 10:00. Owner approval is required before confirmation.";
  } else if (/validate|intake/i.test(text)) {
    output = "Validated synthetic request: Noord de Vries, skin fade, 18 December at 10:00, client@example.test. The request is complete.";
  } else if (/create the calendar|create the approved/i.test(text)) {
    output = "Prepared the calendar event request. No event is claimed before approval and execution.";
  } else if (/confirmation email|send the approved/i.test(text)) {
    output = "Prepared the customer confirmation from the approved booking. No message is claimed before approval.";
  }
  return Response.json({
    choices: [{ message: { content: output } }],
    usage: { prompt_tokens: 120, completion_tokens: 70, total_tokens: 190 },
  });
}

globalThis.fetch = async (input, init = {}) => {
  const url = String(input);
  const method = String(init.method || "GET").toUpperCase();
  const bodyText = typeof init.body === "string" ? init.body : "";
  let body = {};
  try {
    body = bodyText ? JSON.parse(bodyText) : {};
  } catch {
    body = {};
  }

  if (url.includes("api.resend.com/domains")) return jsonResponse({ data: [] });
  if (url.includes("api.resend.com/emails")) {
    if (mock.emailFailure) return jsonResponse({ message: "simulated email failure" }, 500);
    mock.sentEmails += 1;
    return jsonResponse({ id: `mail-noordside-${mock.sentEmails}` });
  }

  if (url.includes("www.googleapis.com/calendar/v3/calendars/primary/events")) {
    if (method === "GET") {
      mock.calendarReads += 1;
      return jsonResponse({
        items: mock.calendarBusy
          ? [
              {
                id: "existing-booking",
                summary: "Existing appointment",
                start: { dateTime: "2026-12-18T10:00:00+01:00" },
                end: { dateTime: "2026-12-18T10:30:00+01:00" },
                status: "confirmed",
              },
            ]
          : [],
      });
    }
    mock.calendarCreateAttempts += 1;
    if (mock.calendarCreateFailure) {
      return jsonResponse({ error: { message: "simulated calendar outage" } }, 500);
    }
    mock.createdEvents += 1;
    return jsonResponse({ id: `event-noordside-${mock.createdEvents}` });
  }

  if (url.startsWith(`${n8nBaseUrl}/api/v1/`)) {
    const parsed = new URL(url);
    const path = parsed.pathname.replace("/api/v1", "");
    mock.n8nCalls.push({ method, path, query: parsed.searchParams });
    if (path === "/workflows" && method === "GET") {
      return jsonResponse({
        data: [
          {
            id: "wf-booking-test",
            name: "Noordside booking test",
            active: true,
            nodes: [
              { name: "Start", type: "n8n-nodes-base.manualTrigger", typeVersion: 1, position: [0, 0], parameters: {} },
              { name: "Prepare", type: "n8n-nodes-base.set", typeVersion: 3.4, position: [200, 0], parameters: {} },
            ],
            connections: { Start: { main: [[{ node: "Prepare", type: "main", index: 0 }]] } },
            settings: {},
            createdAt: "2026-12-01T00:00:00.000Z",
            updatedAt: "2026-12-01T00:00:00.000Z",
          },
        ],
        count: 1,
        nextCursor: null,
      });
    }
    if (path === "/workflows" && method === "POST") {
      return jsonResponse(
        {
          id: "wf-created-by-avenoris",
          name: body.name || "Avenoris test workflow",
          active: false,
          nodes: body.nodes || [],
          connections: body.connections || {},
          settings: body.settings || {},
          createdAt: "2026-12-13T12:00:00.000Z",
          updatedAt: "2026-12-13T12:00:00.000Z",
        },
        201,
      );
    }
    if (path === "/workflows/wf-booking-test" && method === "GET") {
      return jsonResponse({
        id: "wf-booking-test",
        name: "Noordside booking test",
        active: true,
        nodes: [
          { name: "Start", type: "n8n-nodes-base.manualTrigger", typeVersion: 1, position: [0, 0], parameters: {} },
          { name: "Prepare", type: "n8n-nodes-base.set", typeVersion: 3.4, position: [200, 0], parameters: {} },
        ],
        connections: { Start: { main: [[{ node: "Prepare", type: "main", index: 0 }]] } },
        settings: {},
        createdAt: "2026-12-01T00:00:00.000Z",
        updatedAt: "2026-12-01T00:00:00.000Z",
      });
    }
    if (path === "/workflows/wf-booking-test/run" && method === "POST") {
      if (mock.n8nRunFailure) return jsonResponse({ message: "simulated n8n failure" }, 500);
      mock.n8nRunCount += 1;
      return jsonResponse({ executionId: `n8n-exec-${mock.n8nRunCount}` });
    }
    const executionMatch = /^\/executions\/([^/]+)$/.exec(path);
    if (executionMatch && method === "GET") {
      return jsonResponse({
        id: executionMatch[1],
        workflowId: "wf-booking-test",
        status: "success",
        finished: true,
        data: { resultData: { lastNodeExecuted: "Prepare", runData: {} } },
      });
    }
    return jsonResponse({ message: `unmocked n8n path: ${method} ${path}` }, 404);
  }

  mock.providerCalls += 1;
  mock.providerBodies.push(body);
  const text = JSON.stringify(body);
  if (text.includes("Create a delegated execution plan")) return plannerResponse(body);
  if (text.includes("Verify whether")) {
    return Response.json({
      choices: [
        {
          message: {
            content: JSON.stringify({
              pass: true,
              summary: "The steps completed against stored tenant data. External writes stayed behind approval.",
              issues: [],
            }),
          },
        },
      ],
      usage: { prompt_tokens: 80, completion_tokens: 30, total_tokens: 110 },
    });
  }
  return stepResponse(body);
};

/* ------------------------------------------------------------ journey */

async function setupPlatformOwner() {
  const status = await request("/api/setup/status");
  check(status.status === 200 && status.payload.needsOwner === true, "a fresh isolated database needs a platform owner");
  const created = await request("/api/setup/owner", {
    method: "POST",
    body: {
      setupToken,
      email: "owner@avenoris.example",
      password: ownerPassword,
      name: "Avenoris Acceptance Owner",
      businessName: "Avenoris Acceptance Desk",
      industry: "Other",
    },
  });
  check(created.status === 201, "the platform owner account and desk are created through the real setup route");
  return sessionFrom(created);
}

async function onboardCustomer(ownerSession, input) {
  const submitted = await request("/api/public/workspace-requests", {
    method: "POST",
    body: {
      businessName: input.businessName,
      contactName: input.contactName,
      email: input.email,
      businessType: input.businessType,
      automationGoal: input.automationGoal,
      notes: input.notes,
    },
  });
  check(submitted.status === 201, `${input.businessName} can submit a workspace request`);
  const requestId = submitted.payload?.request?.id;
  check(Boolean(requestId), `${input.businessName} request has a stored id`);

  const listed = await request("/api/owner/requests", { session: ownerSession });
  check(
    listed.status === 200 && listed.payload.requests.some((row) => row.id === requestId),
    `${input.businessName} appears in the private Agency Center`,
  );
  const approved = await request(`/api/owner/requests/${requestId}/review`, {
    method: "POST",
    session: ownerSession,
    body: { decision: "approve", note: "Synthetic acceptance test. Fit for onboarding." },
  });
  check(approved.status === 201, `the platform owner approves ${input.businessName}`);
  const inviteUrl = approved.payload?.invitation?.url || "";
  const inviteToken = inviteUrl.split("/os/#invite=")[1] || "";
  check(Boolean(inviteToken), `approval creates a single-use invitation for ${input.businessName}`);

  const preview = await request("/api/public/invitation", {
    method: "POST",
    body: { token: inviteToken },
  });
  check(
    preview.status === 200 &&
      preview.payload.invitation.businessName === input.businessName &&
      preview.payload.invitation.email === input.email,
    `the invitation preview shows only the invited workspace`,
  );
  const accepted = await request("/api/public/invitation/accept", {
    method: "POST",
    body: { token: inviteToken, name: input.contactName, password: customerPassword },
  });
  check(accepted.status === 201, `${input.contactName} accepts the invitation and activates the workspace`);
  check(
    accepted.payload?.activeBusiness?.role === "owner" &&
      accepted.payload?.activeBusiness?.id === approved.payload.request.businessId,
    `${input.businessName} signs in as the owner of the new tenant`,
  );
  const session = sessionFrom(accepted);
  const reused = await request("/api/public/invitation/accept", {
    method: "POST",
    body: { token: inviteToken, name: input.contactName, password: customerPassword },
  });
  check(reused.status === 404, `the ${input.businessName} invitation cannot be replayed`);
  return {
    session,
    requestId,
    businessId: approved.payload.request.businessId,
    email: input.email,
    contactName: input.contactName,
  };
}

async function configureNoordside(customer) {
  const settings = await request("/api/business/settings", {
    method: "PATCH",
    session: customer.session,
    body: {
      name: "Noordside Barber",
      industry: "Barbershops & Salons",
      profile: {
        owner: "Noord de Vries",
        address: "Synthetic 12, Haarlem",
        timezone: "Europe/Amsterdam",
        services: ["Skin fade", "Beard trim", "Cut and beard"],
        openingHours: "Tuesday to Saturday, 09:00-18:00. Closed Sunday and Monday.",
        bookingMode: "owner approval required",
      },
    },
  });
  check(settings.status === 200, "the customer saves their business information");

  for (const memory of [
    {
      title: "Opening hours",
      content: "Tuesday to Saturday, 09:00-18:00. Closed Sunday and Monday. Last appointment starts at 17:30.",
      kind: "fact",
      pinned: true,
    },
    {
      title: "Services and prices",
      content: "Skin fade €32, beard trim €18, cut and beard €45. Appointments last 30 minutes.",
      kind: "fact",
      pinned: true,
    },
    {
      title: "Booking policy",
      content:
        "Collect the customer name, email, preferred date and time, and requested service. Check the calendar. Prepare a proposal. Do not confirm or notify the customer until the owner approves.",
      kind: "process",
      pinned: true,
    },
    {
      title: "Synthetic inbound booking BK-NOORDSIDE-001",
      content:
        "Customer: Noord de Vries (synthetic). Email: client@example.test. Preferred: Friday 18 December 2026 at 10:00 Europe/Amsterdam. Service: skin fade. Channel: test intake. No real message was sent.",
      kind: "client",
      pinned: false,
    },
  ]) {
    const saved = await request("/api/business/memory", {
      method: "POST",
      session: customer.session,
      body: memory,
    });
    check(saved.status === 201, `the customer stores ${memory.title.toLowerCase()} in the Business Brain`);
  }

  const overview = await request("/api/business/overview", { session: customer.session });
  check(
    overview.status === 200 &&
      overview.payload.business.name === "Noordside Barber" &&
      overview.payload.business.industry === "Barbershops & Salons",
    "the customer sees their own configured workspace",
  );

  const aiStatus = await request("/api/business/ai/status", { session: customer.session });
  const agentChain = aiStatus.payload?.ai?.chain || [];
  check(
    aiStatus.status === 200 &&
      aiStatus.payload.ai.agentProvider === "groq" &&
      aiStatus.payload.ai.agentFreeOnly === true &&
      agentChain.length > 0 &&
      agentChain.every((entry) => entry.billing === "free"),
    "all seven agents resolve to a Groq Free provider chain",
  );

  const workflow = await request("/api/business/workflows", {
    method: "POST",
    session: customer.session,
    body: {
      name: "Noordside booking request — configured workflow",
      steps: [
        {
          agentKey: "assistant",
          title: "Validate the booking request",
          instruction: "Read the inbound request, validate the customer, date, time and service against the stored policy.",
        },
        {
          agentKey: "research",
          title: "Find missing information",
          instruction: "Identify missing fields before any availability check or proposal.",
        },
        {
          agentKey: "scheduling",
          title: "Check availability",
          instruction: "Check the requested slot with the read-only calendar tool. Never hold or create an appointment.",
        },
        {
          agentKey: "sales",
          title: "Prepare the proposal",
          instruction: "Prepare the customer-facing booking proposal and state that the owner must approve it.",
        },
        {
          agentKey: "operations",
          title: "Coordinate the owner decision",
          instruction: "Keep the booking unconfirmed until the owner decision is stored. Do not bypass the approval gate.",
        },
        {
          agentKey: "support",
          title: "Prepare the confirmation",
          instruction: "Prepare the confirmation for after approval only. Do not send a message before approval.",
        },
      ],
    },
  });
  check(workflow.status === 201, "the customer installs a real six-step booking workflow definition");
  check(
    workflow.payload?.workflow?.steps?.length === 6 &&
      workflow.payload.workflow.steps.some((row) => row.agentKey === "scheduling") &&
      workflow.payload.workflow.steps.some((row) => row.agentKey === "support"),
    "the workflow definition stores the booking roles and sequence",
  );
  const workflowList = await request("/api/business/workflows", { session: customer.session });
  check(
    workflowList.status === 200 &&
      workflowList.payload.workflows.some((row) => row.name === "Noordside booking request — configured workflow"),
    "the customer can read the configured workflow back",
  );

  await platformStore.upsertIntegration({
    id: crypto.randomUUID(),
    businessId: customer.businessId,
    provider: "google_calendar",
    status: "connected",
    config: { calendar: "primary" },
    credentialsEnc: await sealJson(env, {
      accessToken: "synthetic-calendar-access-token",
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      scopes: ["https://www.googleapis.com/auth/calendar.events"],
    }),
    scopes: ["https://www.googleapis.com/auth/calendar.events"],
    connectedBy: await store.findUserByEmail(customer.email).then((row) => row?.id),
    health: { verified: true, note: "Synthetic acceptance calendar. No Google account was connected." },
    lastCheckedAt: new Date().toISOString(),
    now: new Date().toISOString(),
  });
  await connectWithCredentials({
    platformStore,
    env,
    businessId: customer.businessId,
    userId: await store.findUserByEmail(customer.email).then((row) => row?.id),
    provider: "email_resend",
    credentials: {
      apiKey: "re-noordside-acceptance-key",
      fromAddress: "bookings@noordside.example",
    },
    now: new Date().toISOString(),
  });
  const integrations = await request("/api/business/integrations", { session: customer.session });
  check(
    integrations.status === 200 &&
      integrations.payload.connections.some((row) => row.provider === "google_calendar") &&
      integrations.payload.connections.some((row) => row.provider === "email_resend"),
    "the workspace stores its mocked calendar and email connections",
  );
  check(
    !JSON.stringify(integrations.payload).includes("synthetic-calendar-access-token") &&
      !JSON.stringify(integrations.payload).includes("re-noordside-acceptance-key"),
    "the integration API never returns stored credentials",
  );
}

async function startBooking(customer, scenario, goal) {
  activeScenario = scenario;
  const started = await request("/api/business/orchestrations", {
    method: "POST",
    session: customer.session,
    body: { goal },
  });
  check(started.status === 201, `${scenario}: the owner starts the booking orchestration`);
  return started.payload?.run;
}

async function advanceProviderWindow(businessId, minutes = 2) {
  /* The scenarios are separate customer sessions, not a burst. Move the
     in-memory minute ledger back so it represents elapsed test time. No budget
     limit or provider configuration changes. */
  await d1
    .prepare("UPDATE ai_budget_ledger SET created_at = datetime(created_at, ?) WHERE business_id = ?")
    .bind(`-${Number(minutes) || 2} minutes`, businessId)
    .run();
}

async function readRun(customer, runId) {
  const detail = await request(`/api/business/orchestrations/${runId}`, {
    session: customer.session,
  });
  return { status: detail.status, run: detail.payload?.run };
}

async function decide(customer, taskId, decision) {
  return request(`/api/business/tasks/${taskId}/decision`, {
    method: "POST",
    session: customer.session,
    body: { decision },
  });
}

async function main() {
  step("Platform owner setup");
  const owner = await setupPlatformOwner();
  const ownerMe = await request("/api/auth/me", { session: owner });
  check(ownerMe.payload?.user?.platformRole === "platform_owner", "the operator session resolves the platform-owner role");

  step("Customer request, review and invitation");
  const noordside = await onboardCustomer(owner, {
    businessName: "Noordside Barber",
    contactName: "Noord de Vries",
    email: "noord@noordside.example",
    businessType: "Barbershops & Salons",
    automationGoal:
      "When a customer sends a booking request, collect their name, preferred date and time, and service. Check availability, prepare a booking proposal and notify the owner. Do not confirm appointments until the owner approves.",
    notes: "Synthetic acceptance customer. One chair, Haarlem. No real customer data.",
  });
  check(noordside.businessId !== "", "Noordside Barber has one isolated tenant id");
  const customer = { ...noordside };
  await configureNoordside(customer);

  step("Normal booking with approval gates");
  mock.calendarBusy = false;
  mock.calendarCreateFailure = false;
  const beforeNormalEvents = mock.createdEvents;
  const beforeNormalEmails = mock.sentEmails;
  const normal = await startBooking(
    customer,
    "normal",
    "Handle the synthetic booking request BK-NOORDSIDE-001 for Noordside Barber. Validate the request, check the calendar for 18 December 2026 at 10:00 Europe/Amsterdam, prepare a proposal, and do not confirm or notify until the owner approves. Then create the booking and send the confirmation.",
  );
  check(Boolean(normal?.id), "the normal orchestration is stored with an id");
  check(normal?.status === "needs_approval", "the normal orchestration pauses before any external write");
  check(
    normal?.steps?.length === 6 &&
      normal.steps[0].agentKey === "assistant" &&
      normal.steps[1].agentKey === "research" &&
      normal.steps[2].agentKey === "scheduling" &&
      normal.steps[3].agentKey === "sales" &&
      normal.steps[4].agentKey === "scheduling" &&
      normal.steps[5].agentKey === "support",
    "the planner assigns only the required specialists in sequence",
  );
  check(
    normal.steps.every((row) => row.agentKey !== "developer"),
    "the developer agent is not called for booking work",
  );
  check(
    normal.steps[2].tool?.name === "calendar.check_availability" &&
      normal.steps[2].tool?.status === "completed",
    "the scheduling agent checks availability with the read-only calendar tool",
  );
  check(
    normal.steps[4].tool?.name === "calendar.create_event" &&
      normal.steps[4].tool?.status === "pending_approval",
    "the booking write is parked behind an approval task",
  );
  check(mock.createdEvents === beforeNormalEvents, "no calendar event exists before approval");
  check(mock.sentEmails === beforeNormalEmails, "no customer email exists before approval");
  const normalApprovalTasks = normal.steps.filter((row) => row.tool?.approvalTaskId);
  check(normalApprovalTasks.length === 1, "the plan pauses on the first explicit owner approval task");
  const firstApproval = normal.steps[4].tool.approvalTaskId;
  const customerTasksBefore = await request("/api/business/tasks", { session: customer.session });
  check(
    customerTasksBefore.status === 200 &&
      customerTasksBefore.payload.tasks.some((row) => row.id === firstApproval && row.status === "needs_approval"),
    "the customer sees the pending booking approval in the Task Center",
  );

  const firstDecision = await decide(customer, firstApproval, "approve");
  check(firstDecision.status === 200, "the customer owner approves the booking");
  check(mock.createdEvents === beforeNormalEvents + 1, "the approved booking creates exactly one calendar event");
  check(mock.sentEmails === beforeNormalEmails, "the approval does not send the customer email yet");
  const afterFirst = await readRun(customer, normal.id);
  check(
    afterFirst.run?.status === "needs_approval" &&
      afterFirst.run.steps[5].tool?.status === "pending_approval",
    "the run pauses again before the customer notification",
  );
  const secondApproval = afterFirst.run.steps[5].tool.approvalTaskId;
  check(Boolean(secondApproval), "the confirmation has its own second approval task");
  const secondDecision = await decide(customer, secondApproval, "approve");
  check(secondDecision.status === 200, "the customer owner approves the confirmation email");
  check(mock.sentEmails === beforeNormalEmails + 1, "exactly one simulated confirmation email is attempted after approval");
  const completed = await readRun(customer, normal.id);
  check(completed.run?.status === "completed", "the approved booking orchestration reaches completed");
  check(completed.run?.verification?.pass === true, "the completed booking passes verification");
  check(
    completed.run?.output?.includes("confirmed") || completed.run?.output?.includes("Verification passed"),
    "the completed run stores the verified customer-facing result",
  );
  const normalTasks = await request("/api/business/tasks", { session: customer.session });
  check(
    normalTasks.payload.tasks.filter((row) => row.status === "completed").length >= 4,
    "the Task Center stores completed work for the booking flow",
  );
  const usage = await request("/api/business/ai-usage", { session: customer.session });
  check(usage.status === 200, "the customer can read AI usage");
  check(
    usage.status === 200 && JSON.stringify(usage.payload.usage || {}).length > 2,
    "AI usage is available for the mocked provider calls",
  );
  const activity = await request("/api/business/activity", { session: customer.session });
  check(
    activity.status === 200 &&
      activity.payload.activity.some((row) => /Orchestration completed|booking/i.test(row.detail || "")),
    "the workspace activity feed shows the booking progress and outcome",
  );

  step("Missing information");
  await advanceProviderWindow(customer.businessId);
  const beforeMissingEvents = mock.createdEvents;
  const pendingBeforeMissing = await d1
    .prepare("SELECT COUNT(*) AS count FROM tasks WHERE business_id = ? AND status = 'needs_approval'")
    .bind(customer.businessId)
    .first();
  const missing = await startBooking(
    customer,
    "missing",
    "Handle a synthetic booking request for Noordside Barber. The customer asks for a skin fade but gives no preferred time. Collect the missing information and do not create a booking.",
  );
  check(missing?.status === "completed", "the missing-information flow completes with a request for details");
  check(
    missing?.steps?.length === 3 &&
      missing.steps.every((row) => row.status === "completed") &&
      missing.steps.every((row) => !row.tool || row.tool.name !== "calendar.create_event"),
    "missing information never creates a booking step",
  );
  check(mock.createdEvents === beforeMissingEvents, "missing information creates no calendar event");
  const pendingAfterMissing = await d1
    .prepare("SELECT COUNT(*) AS count FROM tasks WHERE business_id = ? AND status = 'needs_approval'")
    .bind(customer.businessId)
    .first();
  check(
    Number(pendingAfterMissing.count) === Number(pendingBeforeMissing.count),
    "missing information creates no new pending approval",
  );

  step("Unavailable slot");
  await advanceProviderWindow(customer.businessId);
  mock.calendarBusy = true;
  const beforeUnavailableEvents = mock.createdEvents;
  const unavailable = await startBooking(
    customer,
    "unavailable",
    "Handle a synthetic booking request for Noordside Barber at 18 December 2026 10:00, which is already taken. Check availability, propose alternatives and do not book.",
  );
  check(unavailable?.status === "completed", "the unavailable-slot flow completes with alternatives");
  check(
    unavailable?.steps?.[1]?.tool?.name === "calendar.check_availability" &&
      String(unavailable.steps[1].tool.result || "").includes('"available":false'),
    "the availability tool reports the conflicting event",
  );
  check(
    String(unavailable?.output || "").toLowerCase().includes("alternative"),
    "the customer-facing result proposes alternatives",
  );
  check(mock.createdEvents === beforeUnavailableEvents, "an unavailable slot creates no booking");
  mock.calendarBusy = false;

  step("Rejected owner decision");
  await advanceProviderWindow(customer.businessId);
  const beforeRejectEvents = mock.createdEvents;
  const beforeRejectEmails = mock.sentEmails;
  const rejected = await startBooking(
    customer,
    "reject",
    "Prepare a synthetic beard-trim booking for Noordside Barber and wait for the owner. This request is used to test a rejected owner decision.",
  );
  check(rejected?.status === "needs_approval", "the rejection fixture pauses for the owner");
  const rejectTaskId = rejected.steps.find((row) => row.tool?.approvalTaskId)?.tool.approvalTaskId;
  const platformReject = await request(
    `/api/owner/businesses/${customer.businessId}/tasks/${rejectTaskId}/decision`,
    {
      method: "POST",
      session: owner,
      body: { decision: "reject" },
    },
  );
  check(platformReject.status === 200, "the private Agency Center can reject a tenant action");
  check(mock.createdEvents === beforeRejectEvents, "a rejected booking never reaches the calendar");
  check(mock.sentEmails === beforeRejectEmails, "a rejected booking never sends a confirmation");
  const rejectedRun = await readRun(customer, rejected.id);
  check(rejectedRun.run?.status === "failed", "the customer run shows the rejected booking as failed");
  check(
    rejectedRun.run?.steps?.some((row) => /rejected/i.test(row.error || "")),
    "the rejection reason is stored in the customer execution history",
  );

  step("Failed calendar execution");
  await advanceProviderWindow(customer.businessId);
  mock.calendarCreateFailure = true;
  const beforeFailureEmails = mock.sentEmails;
  const failure = await startBooking(
    customer,
    "failure",
    "Prepare a synthetic skin-fade booking for Noordside Barber and wait for the owner. This request forces a calendar failure.",
  );
  check(failure?.status === "needs_approval", "the failure fixture pauses for the owner");
  const failureTaskId = failure.steps.find((row) => row.tool?.approvalTaskId)?.tool.approvalTaskId;
  const attemptsBeforeFailure = mock.calendarCreateAttempts;
  const failureDecision = await decide(customer, failureTaskId, "approve");
  check(failureDecision.status === 200, "the owner approves the failing booking once");
  check(
    mock.calendarCreateAttempts === attemptsBeforeFailure + 1,
    "the failing calendar write is attempted once",
  );
  check(mock.sentEmails === beforeFailureEmails, "a failed calendar write sends no confirmation");
  const failureRun = await readRun(customer, failure.id);
  check(failureRun.run?.status === "failed", "the failed execution is recorded as failed");
  check(
    failureRun.run?.steps?.some((row) => row.tool?.status === "failed" || /calendar|HTTP 500/i.test(row.error || "")),
    "the calendar failure and tool error are stored",
  );
  const secondFailureDecision = await decide(customer, failureTaskId, "approve");
  check(
    [404, 409].includes(secondFailureDecision.status),
    "a failed booking cannot be approved twice into a duplicate write",
  );
  check(
    mock.calendarCreateAttempts === attemptsBeforeFailure + 1,
    "the duplicate approval creates no second calendar attempt",
  );
  mock.calendarCreateFailure = false;

  step("n8n boundary");
  const n8nConnection = await request("/api/business/n8n/connection", {
    method: "POST",
    session: customer.session,
    body: { baseUrl: n8nBaseUrl, apiKey: n8nApiKey },
  });
  check(n8nConnection.status === 201, "the owner stores an encrypted n8n test connection");
  check(n8nConnection.payload?.connection?.status === "connected", "the mocked n8n health check reports connected");
  check(!JSON.stringify(n8nConnection.payload).includes(n8nApiKey), "the n8n API key is not returned");
  const n8nStatus = await request("/api/business/n8n/api/status", { session: customer.session });
  check(
    n8nStatus.status === 200 &&
      n8nStatus.payload.configured === true &&
      n8nStatus.payload.workflowCount === 1,
    "the n8n public API reads the configured test workflow count",
  );
  const n8nCreateRequest = await request("/api/business/n8n/api/workflows", {
    method: "POST",
    session: customer.session,
    body: {
      name: "Noordside acceptance test workflow",
      nodes: [
        {
          name: "Start",
          type: "n8n-nodes-base.manualTrigger",
          typeVersion: 1,
          position: [0, 0],
          parameters: {},
        },
      ],
      connections: {},
      settings: {},
      idempotencyKey: "noordside-n8n-create-1",
    },
  });
  check(n8nCreateRequest.status === 202, "n8n workflow creation waits for owner approval");
  const n8nCreateTask = n8nCreateRequest.payload?.operation?.approvalTaskId;
  const n8nWritesBefore = mock.n8nCalls.filter((call) => call.method !== "GET").length;
  check(Boolean(n8nCreateTask), "the n8n creation request stores its approval task");
  check(n8nWritesBefore === 0, "no n8n mutation exists before approval");
  const n8nCreateDecision = await decide(customer, n8nCreateTask, "approve");
  check(
    n8nCreateDecision.status === 200 &&
      n8nCreateDecision.payload?.n8nOperation?.status === "completed",
    "the approved n8n workflow creation reaches the mocked API",
  );
  check(
    n8nDecisionResponseHasWorkflow(n8nCreateDecision.payload, "wf-created-by-avenoris"),
    "the created n8n workflow id is stored",
  );
  const n8nRunRequest = await request("/api/business/n8n/api/workflows/wf-booking-test/execute", {
    method: "POST",
    session: customer.session,
    body: {},
  });
  check(n8nRunRequest.status === 202, "n8n execution waits for owner approval");
  const n8nRunTask = n8nRunRequest.payload?.operation?.approvalTaskId;
  const n8nRunDecision = await decide(customer, n8nRunTask, "approve");
  check(
    n8nRunDecision.status === 200 &&
      n8nRunDecision.payload?.n8nOperation?.status === "completed",
    "the approved harmless n8n run completes",
  );
  check(
    n8nRunDecision.payload?.n8nOperation?.result?.execution?.status === "success",
    "n8n returns a stored successful execution status",
  );
  mock.n8nRunFailure = true;
  const n8nFailureRequest = await request(
    "/api/business/n8n/api/workflows/wf-booking-test/execute",
    { method: "POST", session: customer.session, body: {} },
  );
  const n8nFailureDecision = await decide(
    customer,
    n8nFailureRequest.payload?.operation?.approvalTaskId,
    "approve",
  );
  check(
    n8nFailureDecision.payload?.n8nOperation?.status === "failed",
    "a mocked n8n failure is stored as failed, not success",
  );
  mock.n8nRunFailure = false;
  check(
    !JSON.stringify(n8nRunDecision.payload).includes(n8nApiKey) &&
      !JSON.stringify(n8nStatus.payload).includes(n8nApiKey),
    "n8n responses never expose the API key",
  );

  step("Proposal review, explicit activation and inbound trigger");
  await advanceProviderWindow(customer.businessId, 10);
  /* The earlier booking scenarios are separate sessions. The process-local
     groq-free minute bucket needs one real elapsed window before this new
     five-step workflow. No limit or configuration is changed. */
  await new Promise((resolve) => setTimeout(resolve, 61_000));
  const submittedProposal = await request("/api/business/proposals", {
    method: "POST",
    session: customer.session,
    body: {
      title: "Noordside appointment booking",
      preset: "appointment_booking",
      analyze: true,
      problem:
        "Accept one incoming booking request, validate the required fields, check the real calendar for conflicts, prepare the appointment, and never create the event or email before the owner approves each write.",
    },
  });
  check(
    submittedProposal.status === 201,
    "the customer submits a real automation proposal",
    JSON.stringify(submittedProposal.payload).slice(0, 400),
  );
  check(
    submittedProposal.payload?.proposal?.status === "in_review" &&
      submittedProposal.payload.proposal.steps.length >= 4,
    "the proposal stores requirements, steps and an explicit review status",
  );
  check(
    submittedProposal.payload?.proposal?.solution?.includes("Operations analysis:"),
    "the configured agent analyzes the request before the owner review",
  );
  const proposalId = submittedProposal.payload?.proposal?.id;
  const ownerProposalList = await request("/api/owner/proposals", { session: owner });
  check(
    ownerProposalList.status === 200 &&
      ownerProposalList.payload.proposals.some((row) => row.id === proposalId),
    "the proposal appears in the private Agency Center",
  );
  const approvedProposal = await request(`/api/owner/proposals/${proposalId}/review`, {
    method: "POST",
    session: owner,
    body: { decision: "approve", note: "Synthetic acceptance approval. Configure with approval gates." },
  });
  check(
    approvedProposal.status === 200 && approvedProposal.payload.proposal.status === "approved",
    "the platform owner approves the proposal as a separate decision",
  );
  const implemented = await request(`/api/owner/proposals/${proposalId}/implement`, {
    method: "POST",
    session: owner,
    body: {},
  });
  check(implemented.status === 201, "the approved proposal becomes a real workflow implementation");
  check(
    implemented.payload?.workflow?.status === "paused" &&
      implemented.payload?.trigger?.status === "paused",
    "implementation creates a paused workflow and trigger, not an active automation",
  );
  check(Boolean(implemented.payload?.secret), "the owner receives the trigger secret exactly once");
  const triggerId = implemented.payload?.trigger?.id;
  const triggerKey = implemented.payload?.secret;
  const prematureActivation = await request(`/api/owner/proposals/${proposalId}/activate`, {
    method: "POST",
    session: owner,
    body: {},
  });
  check(
    prematureActivation.status === 409 &&
      prematureActivation.payload?.error?.code === "PROPOSAL_NOT_TESTED",
    "an untested implementation cannot be activated",
  );
  const testedProposal = await request(`/api/owner/proposals/${proposalId}/test`, {
    method: "POST",
    session: owner,
    body: {},
  });
  check(
    testedProposal.status === 200 &&
      testedProposal.payload?.proposal?.status === "tested" &&
      testedProposal.payload?.workflow?.status === "paused" &&
      testedProposal.payload?.trigger?.status === "paused" &&
      testedProposal.payload?.checks?.every((row) => row.ok),
    "the owner validates configuration and connected integrations before activation",
    JSON.stringify(testedProposal.payload).slice(0, 1200),
  );
  const customerOwnerAttempt = await request(`/api/owner/proposals/${proposalId}/review`, {
    method: "POST",
    session: customer.session,
    body: { decision: "approve" },
  });
  check(customerOwnerAttempt.status === 403, "a customer cannot review their own proposal in the private Agency Center");
  const triggerPath = `/api/public/automation-trigger/${triggerId}`;
  const triggerHeaders = { "x-avenoris-trigger-key": triggerKey, "idempotency-key": "noordside-trigger-001" };
  const pausedTrigger = await request(triggerPath, {
    method: "POST",
    headers: triggerHeaders,
    body: {
      customerName: "Noord de Vries",
      email: "client@example.test",
      start: "2026-12-18T10:00:00+01:00",
      end: "2026-12-18T10:30:00+01:00",
      service: "Skin fade",
    },
  });
  check(pausedTrigger.status === 409, "a paused trigger rejects an incoming request");
  const activated = await request(`/api/owner/proposals/${proposalId}/activate`, {
    method: "POST",
    session: owner,
    body: {},
  });
  check(
    activated.status === 200 &&
      activated.payload?.workflow?.status === "active" &&
      activated.payload?.trigger?.status === "active",
    "only the explicit activation decision makes the workflow and trigger live",
  );
  const ownerAutomation = await request(`/api/owner/proposals/${proposalId}/automation`, {
    session: owner,
  });
  check(
    ownerAutomation.status === 200 &&
      ownerAutomation.payload?.workflow?.status === "active" &&
      ownerAutomation.payload?.trigger?.status === "active" &&
      !JSON.stringify(ownerAutomation.payload).includes(triggerKey),
    "the platform owner can inspect the delivery without receiving its trigger secret",
  );
  const activeReview = await request(`/api/owner/proposals/${proposalId}/review`, {
    method: "POST",
    session: owner,
    body: { decision: "reject" },
  });
  check(
    activeReview.status === 409 && activeReview.payload?.error?.code === "PROPOSAL_FINALIZED",
    "an active proposal cannot be silently rejected while its workflow keeps running",
  );
  const unauthorizedTrigger = await request(triggerPath, {
    method: "POST",
    headers: { "x-avenoris-trigger-key": "wrong-secret" },
    body: {},
  });
  check(unauthorizedTrigger.status === 401, "an invalid trigger secret is rejected before storage");
  const missingTrigger = await request(triggerPath, {
    method: "POST",
    headers: { "x-avenoris-trigger-key": triggerKey, "idempotency-key": "noordside-trigger-missing" },
    body: { customerName: "Noord de Vries" },
  });
  check(
    missingTrigger.status === 422 &&
      missingTrigger.payload?.missing?.includes("email") &&
      missingTrigger.payload?.status === "needs_information",
    "missing booking information is stored as needs_information and starts no workflow",
  );
  mock.calendarBusy = true;
  const busyTrigger = await request(triggerPath, {
    method: "POST",
    headers: { "x-avenoris-trigger-key": triggerKey, "idempotency-key": "noordside-trigger-busy" },
    body: {
      customerName: "Noord de Vries",
      email: "client@example.test",
      start: "2026-12-18T10:00:00+01:00",
      end: "2026-12-18T10:30:00+01:00",
      service: "Skin fade",
    },
  });
  check(
    busyTrigger.status === 409 && busyTrigger.payload?.error?.code === "TIME_UNAVAILABLE",
    "an unavailable time is rejected before any booking workflow starts",
  );
  mock.calendarBusy = false;
  const beforeTriggerEvents = mock.createdEvents;
  const beforeTriggerEmails = mock.sentEmails;
  const validTrigger = await request(triggerPath, {
    method: "POST",
    headers: triggerHeaders,
    body: {
      customerName: "Noord de Vries",
      email: "client@example.test",
      start: "2026-12-18T10:00:00+01:00",
      end: "2026-12-18T10:30:00+01:00",
      service: "Skin fade",
    },
  });
  check(validTrigger.status === 200 || validTrigger.status === 202, "a valid signed trigger is accepted");
  const triggerRun = validTrigger.payload?.run;
  check(
    triggerRun?.status === "needs_approval" &&
      triggerRun.steps.some((row) => row.tool?.name === "calendar.create_event" && row.status === "needs_approval"),
    "the triggered workflow pauses at its calendar write approval",
  );
  check(mock.createdEvents === beforeTriggerEvents, "the trigger creates no calendar event before approval");
  check(mock.sentEmails === beforeTriggerEmails, "the trigger sends no email before approval");
  const triggerPendingStep = triggerRun.steps.find((row) => row.status === "needs_approval");
  const triggerFirstDecision = await decide(customer, triggerPendingStep.taskId, "approve");
  check(triggerFirstDecision.status === 200, "the owner approves the triggered calendar write");
  check(mock.createdEvents === beforeTriggerEvents + 1, "the approved triggered write creates one calendar event");
  check(mock.sentEmails === beforeTriggerEmails, "the calendar approval does not send the email yet");
  const afterFirstTrigger = await request(`/api/business/workflows`, { session: customer.session });
  const triggerRunAfterFirst = afterFirstTrigger.payload?.runs?.find((row) => row.id === triggerRun.id);
  check(
    triggerRunAfterFirst?.status === "needs_approval" &&
      triggerRunAfterFirst.steps.some((row) => row.tool?.name === "email.send" && row.status === "needs_approval"),
    "the same triggered run pauses again at the email approval",
  );
  const triggerSecondStep = triggerRunAfterFirst.steps.find((row) => row.status === "needs_approval");
  const triggerSecondDecision = await decide(customer, triggerSecondStep.taskId, "approve");
  check(triggerSecondDecision.status === 200, "the owner approves the confirmation email");
  check(mock.sentEmails === beforeTriggerEmails + 1, "the approved confirmation sends exactly one simulated email");
  const finalTriggerList = await request(`/api/business/workflows`, { session: customer.session });
  const finalTriggerRun = finalTriggerList.payload?.runs?.find((row) => row.id === triggerRun.id);
  check(finalTriggerRun?.status === "completed", "the triggered workflow reaches completed in the same run");
  check(
    finalTriggerList.payload?.triggerEvents?.some((event) => event.status === "completed"),
    "the durable trigger event is marked completed",
  );
  const listedProposalWorkflow = finalTriggerList.payload?.workflows?.find(
    (row) => row.id === triggerRun.workflowId,
  );
  const availabilityStep = listedProposalWorkflow?.steps?.find(
    (row) => row.tool?.name === "calendar.check_availability",
  );
  const createEventStep = listedProposalWorkflow?.steps?.find(
    (row) => row.tool?.name === "calendar.create_event",
  );
  check(
    availabilityStep?.tool?.risk === "read" && createEventStep?.tool?.risk === "write",
    "the workflow view classifies calendar read and write actions separately",
  );
  const duplicateTrigger = await request(triggerPath, {
    method: "POST",
    headers: triggerHeaders,
    body: {
      customerName: "Noord de Vries",
      email: "client@example.test",
      start: "2026-12-18T10:00:00+01:00",
      end: "2026-12-18T10:30:00+01:00",
      service: "Skin fade",
    },
  });
  check(
    duplicateTrigger.status === 200 && duplicateTrigger.payload?.duplicate === true,
    "a duplicate webhook key is acknowledged without starting a second run",
  );
  check(mock.createdEvents === beforeTriggerEvents + 1, "a duplicate webhook cannot create a second booking");

  step("Email provider failure");
  const beforeEmailFailureEvents = mock.createdEvents;
  const beforeEmailFailureEmails = mock.sentEmails;
  mock.emailFailure = true;
  const emailFailureTrigger = await request(triggerPath, {
    method: "POST",
    headers: { ...triggerHeaders, "idempotency-key": "noordside-trigger-email-failure" },
    body: {
      customerName: "Noord de Vries",
      email: "client@example.test",
      start: "2026-12-18T11:00:00+01:00",
      end: "2026-12-18T11:30:00+01:00",
      service: "Beard trim",
    },
  });
  const emailFailureRun = emailFailureTrigger.payload?.run;
  check(
    [200, 202].includes(emailFailureTrigger.status) && emailFailureRun?.status === "needs_approval",
    "a second booking enters the same workflow and pauses at the calendar approval",
  );
  const emailFailureCalendarTask = emailFailureRun?.steps?.find(
    (row) => row.tool?.name === "calendar.create_event" && row.status === "needs_approval",
  )?.tool?.approvalTaskId;
  const emailFailureCalendarDecision = await decide(customer, emailFailureCalendarTask, "approve");
  check(emailFailureCalendarDecision.status === 200, "the owner approves the second calendar write");
  check(
    mock.createdEvents === beforeEmailFailureEvents + 1,
    "the second calendar write exists before the email provider fails",
  );
  const afterEmailCalendar = await request("/api/business/workflows", { session: customer.session });
  const emailFailureAfterCalendar = afterEmailCalendar.payload?.runs?.find(
    (row) => row.id === emailFailureRun?.id,
  );
  const emailFailureEmailTask = emailFailureAfterCalendar?.steps?.find(
    (row) => row.tool?.name === "email.send" && row.status === "needs_approval",
  )?.tool?.approvalTaskId;
  const emailFailureEmailDecision = await decide(customer, emailFailureEmailTask, "approve");
  check(emailFailureEmailDecision.status === 200, "the owner approves the failing confirmation");
  check(
    mock.sentEmails === beforeEmailFailureEmails,
    "a failed email provider call does not claim a confirmation was sent",
  );
  const afterEmailFailure = await request("/api/business/workflows", { session: customer.session });
  const failedEmailRun = afterEmailFailure.payload?.runs?.find((row) => row.id === emailFailureRun?.id);
  check(failedEmailRun?.status === "failed", "the email failure closes the triggered run as failed");
  check(
    afterEmailFailure.payload?.triggerEvents?.some(
      (event) => event.idempotencyKey === "noordside-trigger-email-failure" && event.status === "failed",
    ),
    "the trigger event records the email failure instead of success",
  );
  mock.emailFailure = false;

  step("Pausing blocks a parked write");
  const beforePausedApprovalEvents = mock.createdEvents;
  const pausedApprovalTrigger = await request(triggerPath, {
    method: "POST",
    headers: { ...triggerHeaders, "idempotency-key": "noordside-trigger-paused-approval" },
    body: {
      customerName: "Noord de Vries",
      email: "client@example.test",
      start: "2026-12-18T12:00:00+01:00",
      end: "2026-12-18T12:30:00+01:00",
      service: "Skin fade",
    },
  });
  const pausedApprovalRun = pausedApprovalTrigger.payload?.run;
  const pausedApprovalTask = pausedApprovalRun?.steps?.find(
    (row) => row.tool?.name === "calendar.create_event" && row.status === "needs_approval",
  )?.tool?.approvalTaskId;
  check(Boolean(pausedApprovalTask), "a third booking pauses with a calendar approval");
  const ownerPaused = await request(`/api/owner/proposals/${proposalId}/pause`, {
    method: "POST",
    session: owner,
    body: {},
  });
  check(
    ownerPaused.status === 200 &&
      ownerPaused.payload?.proposal?.status === "paused" &&
      ownerPaused.payload?.workflow?.status === "paused",
    "the platform owner can pause a customer automation from the Agency Center",
  );
  const blockedApproval = await decide(customer, pausedApprovalTask, "approve");
  check(
    blockedApproval.status === 409 &&
      blockedApproval.payload?.error?.code === "WORKFLOW_INACTIVE" &&
      mock.createdEvents === beforePausedApprovalEvents,
    "a paused workflow cannot execute a parked calendar write",
  );
  const resumedAfterPause = await request(`/api/owner/proposals/${proposalId}/activate`, {
    method: "POST",
    session: owner,
    body: {},
  });
  check(
    resumedAfterPause.status === 200 && resumedAfterPause.payload?.workflow?.status === "active",
    "the owner can explicitly resume the paused automation",
  );
  const resumedApproval = await decide(customer, pausedApprovalTask, "approve");
  check(
    resumedApproval.status === 200 && mock.createdEvents === beforePausedApprovalEvents + 1,
    "the same parked approval runs after explicit resume",
  );
  const pausedApprovalAfterCalendar = await request("/api/business/workflows", { session: customer.session });
  const pausedRunAfterCalendar = pausedApprovalAfterCalendar.payload?.runs?.find(
    (row) => row.id === pausedApprovalRun?.id,
  );
  const pausedApprovalEmailTask = pausedRunAfterCalendar?.steps?.find(
    (row) => row.tool?.name === "email.send" && row.status === "needs_approval",
  )?.tool?.approvalTaskId;
  const pausedApprovalEmail = await decide(customer, pausedApprovalEmailTask, "approve");
  check(pausedApprovalEmail.status === 200, "the resumed workflow can finish its confirmation");

  step("Workflow versioning, pause and secret rotation");
  const workflowId = implemented.payload?.workflow?.id;
  const versions = await request(`/api/business/workflows/${workflowId}/versions`, {
    session: customer.session,
  });
  check(
    versions.status === 200 && versions.payload.versions.some((row) => row.version === 1),
    "the owner can inspect stored workflow versions",
  );
  const rolledBack = await request(`/api/business/workflows/${workflowId}/rollback`, {
    method: "POST",
    session: customer.session,
    body: { version: 1 },
  });
  check(
    rolledBack.status === 200 &&
      rolledBack.payload.workflow.status === "paused" &&
      rolledBack.payload.workflow.version === 2,
    "a rollback creates a new paused version and never silently activates it",
  );
  const rollbackActivation = await request(`/api/owner/proposals/${proposalId}/activate`, {
    method: "POST",
    session: owner,
    body: { workflowId },
  });
  check(
    rollbackActivation.status === 200 && rollbackActivation.payload.workflow.status === "active",
    "the rolled-back workflow requires a new explicit owner activation",
  );
  const versionsAfterActivation = await request(`/api/business/workflows/${workflowId}/versions`, {
    session: customer.session,
  });
  check(
    versionsAfterActivation.status === 200 &&
      versionsAfterActivation.payload.versions.filter((row) => row.status === "active").length === 1 &&
      versionsAfterActivation.payload.versions.find((row) => row.status === "active")?.version === 2,
    "only the current workflow version is marked active",
  );
  const pauseNotificationsBefore = await d1
    .prepare("SELECT COUNT(*) AS count FROM notification_events WHERE business_id = ? AND category = 'workflow_paused'")
    .bind(customer.businessId)
    .first();
  const pausedWorkflow = await request(`/api/business/workflows/${workflowId}/pause`, {
    method: "POST",
    session: customer.session,
    body: {},
  });
  check(
    pausedWorkflow.status === 200 &&
      pausedWorkflow.payload.workflow.status === "paused" &&
      pausedWorkflow.payload.trigger.status === "paused",
    "pausing a workflow also pauses its incoming trigger",
  );
  const pauseNotificationsAfter = await d1
    .prepare("SELECT COUNT(*) AS count FROM notification_events WHERE business_id = ? AND category = 'workflow_paused'")
    .bind(customer.businessId)
    .first();
  check(
    Number(pauseNotificationsAfter.count) > Number(pauseNotificationsBefore.count),
    "the direct workflow pause creates its own notification",
  );
  const pausedEvent = await request(triggerPath, {
    method: "POST",
    headers: { "x-avenoris-trigger-key": triggerKey, "idempotency-key": "noordside-trigger-paused" },
    body: {},
  });
  check(pausedEvent.status === 409, "a paused workflow cannot receive trigger events");
  const rotated = await request(`/api/business/workflows/${workflowId}/rotate`, {
    method: "POST",
    session: customer.session,
    body: {},
  });
  check(
    rotated.status === 200 && Boolean(rotated.payload.secret) && rotated.payload.trigger.status === "paused",
    "secret rotation returns one new secret and pauses the trigger",
  );
  const oldSecret = await request(triggerPath, {
    method: "POST",
    headers: { "x-avenoris-trigger-key": triggerKey, "idempotency-key": "noordside-trigger-old" },
    body: {},
  });
  check(oldSecret.status === 401, "a rotated trigger secret stops working immediately");
  const reactivated = await request(`/api/owner/proposals/${proposalId}/activate`, {
    method: "POST",
    session: owner,
    body: { workflowId },
  });
  check(reactivated.status === 200 && reactivated.payload.trigger.status === "active", "the new secret is active only after explicit owner activation");
  const newTriggerKey = rotated.payload.secret;
  const disconnected = await request("/api/business/integrations/google_calendar/disconnect", {
    method: "POST",
    session: customer.session,
    body: {},
  });
  check(disconnected.status === 200, "the customer can disconnect the calendar integration");
  const disconnectedTrigger = await request(triggerPath, {
    method: "POST",
    headers: { "x-avenoris-trigger-key": newTriggerKey, "idempotency-key": "noordside-trigger-disconnected" },
    body: {
      customerName: "Noord de Vries",
      email: "client@example.test",
      start: "2026-12-18T11:00:00+01:00",
      end: "2026-12-18T11:30:00+01:00",
      service: "Beard trim",
    },
  });
  check(
    disconnectedTrigger.status >= 400 &&
      disconnectedTrigger.payload?.error?.code !== "TIME_UNAVAILABLE",
    "a disconnected integration fails the incoming event instead of pretending success",
  );

  step("Owner visibility and tenant isolation");
  const ownerOverview = await request("/api/owner/overview", { session: owner });
  check(
    ownerOverview.status === 200 &&
      ownerOverview.payload.businesses.some((row) => row.id === customer.businessId),
    "the platform owner sees Noordside Barber in the Agency Center",
  );
  const ownerBusiness = await request(`/api/owner/businesses/${customer.businessId}`, {
    session: owner,
  });
  check(
    ownerBusiness.status === 200 &&
      ownerBusiness.payload.agents.length === 7 &&
      Array.isArray(ownerBusiness.payload.tasks),
    "the platform owner can inspect the tenant's seven agents and task history",
  );
  const ownerAudit = await request("/api/owner/audit", { session: owner });
  const rejectionAudit = await d1
    .prepare("SELECT action FROM audit_log WHERE action = 'platform.task_approval_rejected' LIMIT 1")
    .first();
  check(
    ownerAudit.status === 200 && Boolean(rejectionAudit?.action),
    "the owner rejection is auditable",
  );

  const second = await onboardCustomer(owner, {
    businessName: "Canal Cuts",
    contactName: "Mila Jansen",
    email: "mila@canalcuts.example",
    businessType: "Barbershops & Salons",
    automationGoal: "Answer booking questions and prepare appointment proposals for owner approval.",
    notes: "Second synthetic tenant for isolation checks. No real customer data.",
  });
  const other = { ...second };
  const crossRun = await request(`/api/business/orchestrations/${normal.id}`, {
    session: other.session,
  });
  check(crossRun.status === 404, "Canal Cuts cannot read a Noordside orchestration");
  const crossDecision = await decide(other, secondApproval, "approve");
  check(crossDecision.status === 404, "Canal Cuts cannot decide a Noordside approval task");
  const otherTasks = await request("/api/business/tasks", { session: other.session });
  check(
    otherTasks.status === 200 &&
      otherTasks.payload.tasks.every((row) => row.id !== secondApproval && row.businessId !== customer.businessId),
    "Canal Cuts only sees its own task rows",
  );
  const otherWorkflows = await request("/api/business/workflows", { session: other.session });
  check(
    otherWorkflows.status === 200 &&
      (otherWorkflows.payload.workflows || []).every((row) => row.id !== workflowId) &&
      (otherWorkflows.payload.triggers || []).every((row) => row.id !== triggerId) &&
      (otherWorkflows.payload.triggerEvents || []).every((row) => row.triggerId !== triggerId),
    "another tenant cannot read the Noordside workflow, trigger or events",
  );
  const otherMemory = await request("/api/business/memory", { session: other.session });
  check(
    otherMemory.status === 200 &&
      (otherMemory.payload.entries || []).every((row) => row.businessId !== customer.businessId),
    "Canal Cuts cannot read Noordside Business Brain rows",
  );
  const otherOwner = await request("/api/owner/overview", { session: other.session });
  check(otherOwner.status === 403, "a customer cannot access the private Agency Center");
  const customerOwner = await request(`/api/owner/businesses/${customer.businessId}`, {
    session: customer.session,
  });
  check(customerOwner.status === 403, "Noordside cannot access platform-owner tenant controls");
  const beforeSuspendedEvents = mock.createdEvents;
  await store.setBusinessStatus(customer.businessId, "inactive", new Date().toISOString());
  const suspendedTrigger = await request(triggerPath, {
    method: "POST",
    headers: { "x-avenoris-trigger-key": newTriggerKey, "idempotency-key": "noordside-trigger-suspended" },
    body: {
      customerName: "Noord de Vries",
      email: "client@example.test",
      start: "2026-12-18T13:00:00+01:00",
      end: "2026-12-18T13:30:00+01:00",
      service: "Beard trim",
    },
  });
  check(
    suspendedTrigger.status === 409 &&
      suspendedTrigger.payload?.error?.code === "BUSINESS_INACTIVE" &&
      mock.createdEvents === beforeSuspendedEvents,
    "a suspended workspace cannot execute an inbound automation",
  );
  await store.setBusinessStatus(customer.businessId, "active", new Date().toISOString());

  const auditRows = await d1
    .prepare("SELECT action FROM audit_log WHERE business_id = ? ORDER BY created_at")
    .bind(customer.businessId)
    .all();
  const actions = new Set(auditRows.results.map((row) => row.action));
  for (const action of [
    "orchestrator.planned",
    "orchestrator.tool_needs_approval",
    "orchestrator.tool_approved",
    "orchestrator.run_completed",
  ]) {
    check(actions.has(action), `the audit log records ${action}`);
  }
  const usageRows = await d1
    .prepare("SELECT COUNT(*) AS count, COALESCE(SUM(total_tokens), 0) AS tokens FROM ai_usage WHERE business_id = ?")
    .bind(customer.businessId)
    .first();
  check(Number(usageRows.count) > 0 && Number(usageRows.tokens) > 0, "the database stores AI usage rows for the booking runs");
  const taskRows = await d1
    .prepare("SELECT COUNT(*) AS count FROM tasks WHERE business_id = ?")
    .bind(customer.businessId)
    .first();
  check(Number(taskRows.count) >= 12, "the database stores the booking task and approval history");

  step("Notifications from real application events");
  const ownerDeskId = await platformOwnerBusinessId(platformStore);
  const customerInbox = await request("/api/business/notifications", { session: customer.session });
  const ownerInbox = await request("/api/business/notifications", { session: owner });
  const otherInbox = await request("/api/business/notifications", { session: other.session });
  check(
    customerInbox.status === 200 && Array.isArray(customerInbox.payload.events) && customerInbox.payload.events.length > 0,
    "the customer reads a notification inbox without owner access",
  );
  check(
    ownerInbox.status === 200 && ownerInbox.payload.events.length > 0,
    "the platform owner reads its private desk inbox",
    `${ownerInbox.status} ${JSON.stringify(ownerInbox.payload).slice(0, 200)}`,
  );
  check(
    customerInbox.payload.events.every((row) => ["customer", "business"].includes(row.audience)),
    "the customer inbox holds no platform-only event",
  );
  const customerCategoryIds = new Set((customerInbox.payload.categories || []).map((row) => row.id));
  const ownerCategoryIds = new Set((ownerInbox.payload.categories || []).map((row) => row.id));
  check(
    !customerCategoryIds.has("customer_request") &&
      !customerCategoryIds.has("proposal_review") &&
      !customerCategoryIds.has("workflow_validated"),
    "the customer preference list hides platform-only categories",
  );
  check(
    ownerCategoryIds.has("customer_request") &&
      ownerCategoryIds.has("proposal_review") &&
      ownerCategoryIds.has("workflow_validated"),
    "the platform-owner preference list includes owner categories",
  );
  const insecurePush = await request("/api/business/notifications/subscribe", {
    method: "POST",
    session: customer.session,
    body: {
      endpoint: "http://push.example.test/device",
      keys: { p256dh: "x".repeat(87), auth: "x".repeat(22) },
    },
  });
  check(insecurePush.status === 400, "an insecure push endpoint is refused");
  const privatePush = await request("/api/business/notifications/subscribe", {
    method: "POST",
    session: customer.session,
    body: {
      endpoint: "https://127.0.0.1/push/device",
      keys: { p256dh: "x".repeat(87), auth: "x".repeat(22) },
    },
  });
  check(privatePush.status === 400, "a loopback push endpoint is refused");
  const malformedPush = await request("/api/business/notifications/subscribe", {
    method: "POST",
    session: customer.session,
    body: {
      endpoint: "https://push.example.test/device",
      keys: { p256dh: "%%%", auth: "%%%" },
    },
  });
  check(malformedPush.status === 400, "malformed browser push keys are a client error, not a server crash");
  check(
    ownerInbox.payload.events.every((row) => ["platform", "business"].includes(row.audience)),
    "the platform-owner inbox holds no customer-only event",
  );
  const otherIds = new Set((otherInbox.payload.events || []).map((row) => row.id));
  check(
    customerInbox.payload.events.every((row) => !otherIds.has(row.id)),
    "two tenants do not share notification rows",
  );
  check(
    customerInbox.payload.events.every((row) => String(row.url).startsWith("/os/#")),
    "every stored notification points into the app",
  );
  const approvalLink = customerInbox.payload.events.find((row) => row.category === "approval_needed");
  check(approvalLink?.url === "/os/#approvals", "an approval notification links to the approval page");
  const completionLink = customerInbox.payload.events.find((row) => row.category === "automation_completed");
  check(completionLink?.url === "/os/#workflows", "a completion notification links to the workflow page");

  const realEventRows = await d1
    .prepare(
      "SELECT id, business_id, audience, category, dedupe_key, url, title, body, user_id FROM notification_events",
    )
    .all();
  const customerCategories = new Set(
    realEventRows.results
      .filter((row) => row.business_id === customer.businessId && ["customer", "business"].includes(row.audience))
      .map((row) => row.category),
  );
  const ownerCategories = new Set(
    realEventRows.results
      .filter((row) => row.business_id === ownerDeskId && ["platform", "business"].includes(row.audience))
      .map((row) => row.category),
  );
  for (const category of [
    "workflow_activated",
    "workflow_paused",
    "approval_needed",
    "automation_completed",
    "automation_failed",
    "integration_disconnected",
  ]) {
    check(customerCategories.has(category), `a real event created the customer ${category} notification`);
  }
  const approvalNotifications = realEventRows.results.filter(
    (row) =>
      row.business_id === customer.businessId &&
      row.category === "approval_needed" &&
      row.audience === "business",
  );
  const approvalKeys = new Set(approvalNotifications.map((row) => row.dedupe_key));
  check(
    approvalKeys.size >= 4,
    "each distinct pending approval created its own notification",
    `${approvalKeys.size} approval events`,
  );
  for (const category of [
    "customer_request",
    "proposal_review",
    "workflow_validated",
    "workflow_activated",
    "workflow_paused",
    "approval_needed",
    "automation_failed",
    "integration_disconnected",
  ]) {
    check(ownerCategories.has(category), `a real event created the platform ${category} notification`);
  }
  const platformPreviews = realEventRows.results.filter((row) =>
    ["customer_request", "proposal_review"].includes(row.category),
  );
  check(
    platformPreviews.length > 0 &&
      platformPreviews.every((row) => !String(row.body).includes("@") && !String(row.body).includes("Noordside")),
    "owner previews contain no customer name or address",
  );

  const firstUnread = customerInbox.payload.events.find((row) => !row.readAt);
  check(Boolean(firstUnread), "the customer inbox has an unread event");
  const readOne = await request(`/api/business/notifications/${firstUnread.id}/read`, {
    method: "POST",
    session: customer.session,
  });
  check(readOne.status === 200 && readOne.payload.ok === true, "opening one notification marks it read");
  const afterRead = await request("/api/business/notifications", { session: customer.session });
  check(
    afterRead.payload.events.find((row) => row.id === firstUnread.id)?.readAt,
    "the read state survives a second inbox fetch",
  );
  const readAgain = await request(`/api/business/notifications/${firstUnread.id}/read`, {
    method: "POST",
    session: customer.session,
  });
  check(readAgain.status === 200 && readAgain.payload.unread === readOne.payload.unread, "a repeated read is idempotent");

  const duplicateKey = `simulation:duplicate:${Date.now()}`;
  const duplicateArgs = {
    platformStore,
    env,
    businessId: customer.businessId,
    category: "security_event",
    dedupeKey: duplicateKey,
    title: "Avenoris — Duplicate control",
    body: "This event must exist once.",
    url: "/os/#notifications",
    audience: "customer",
  };
  const firstDelivery = await notify(duplicateArgs);
  const secondDelivery = await notify(duplicateArgs);
  const duplicateCount = await d1
    .prepare("SELECT COUNT(*) AS count FROM notification_events WHERE business_id = ? AND dedupe_key LIKE ?")
    .bind(customer.businessId, `customer:%:${duplicateKey}`)
    .first();
  check(
    firstDelivery.duplicate === false && secondDelivery.duplicate === true && Number(duplicateCount.count) === 1,
    "a repeated event is stored once",
  );

  const platformProbe = await notify({
    platformStore,
    env,
    businessId: customer.businessId,
    category: "security_event",
    dedupeKey: `simulation:platform-probe:${Date.now()}`,
    title: "Avenoris — Owner-only probe",
    body: "Never visible to the customer.",
    url: "/os/#platform",
    audience: "platform",
  });
  const afterProbe = await request("/api/business/notifications", { session: customer.session });
  check(
    !(afterProbe.payload.events || []).some((row) => row.id === platformProbe.event?.id),
    "a platform-only event stays out of the customer inbox",
  );
  const probeRead = await request(`/api/business/notifications/${platformProbe.event.id}/read`, {
    method: "POST",
    session: customer.session,
  });
  check(probeRead.status === 404, "a customer cannot mark a platform-only event read");

  const crossTenantRead = await request(`/api/business/notifications/${firstUnread.id}/read`, {
    method: "POST",
    session: other.session,
  });
  check(crossTenantRead.status === 404, "another tenant cannot read this notification");

  const ownerBefore = await request("/api/business/notifications", { session: owner });
  const markAll = await request("/api/business/notifications/read-all", {
    method: "POST",
    session: customer.session,
  });
  const afterAll = await request("/api/business/notifications", { session: customer.session });
  const ownerAfter = await request("/api/business/notifications", { session: owner });
  check(markAll.status === 200 && markAll.payload.unread === 0, "mark all as read clears the customer badge");
  check(
    afterAll.payload.events.filter((row) => ["customer", "business"].includes(row.audience)).every((row) => row.readAt),
    "every visible customer event is now read",
  );
  check(
    ownerBefore.payload.unread > 0 && ownerAfter.payload.unread === ownerBefore.payload.unread,
    "a customer read action does not clear the owner badge",
  );
  check(ownerAfter.payload.unread > 0, "owner-only events remain unread for the owner");

  const addMember = await request("/api/business/team", {
    method: "POST",
    session: customer.session,
    body: { email: other.email },
  });
  check(
    addMember.status === 201 && addMember.payload.pending === true,
    "the workspace owner creates a consent-based invitation for the second member",
  );
  const sharedInvite = String(addMember.payload.invitation?.url || "").split("/os/#invite=")[1] || "";
  const prematureSwitch = await request("/api/auth/switch-business", {
    method: "POST",
    session: other.session,
    body: { businessId: customer.businessId },
  });
  check(prematureSwitch.status === 403, "an unaccepted team invitation grants no access");
  const acceptedTeam = await request("/api/public/invitation/accept", {
    method: "POST",
    body: { token: sharedInvite, name: "Mila Jansen", password: customerPassword },
  });
  check(
    acceptedTeam.status === 201 && acceptedTeam.payload.activeBusiness?.role === "member",
    "the second member accepts the link and joins as a member",
  );
  other.session = sessionFrom(acceptedTeam);
  const memberSwitch = await request("/api/auth/switch-business", {
    method: "POST",
    session: other.session,
    body: { businessId: customer.businessId },
  });
  check(memberSwitch.status === 200, "the second member can switch into the shared workspace");
  const memberInbox = await request("/api/business/notifications", { session: other.session });
  check(
    memberInbox.status === 200 && memberInbox.payload.events.length > 0,
    "the second member reads the shared workspace inbox",
  );

  const perUserProbe = await notify({
    platformStore,
    env,
    businessId: customer.businessId,
    category: "security_event",
    dedupeKey: `simulation:per-user:${Date.now()}`,
    title: "Avenoris — Per-user read probe",
    body: "One member marks this read without clearing the other badge.",
    url: "/os/#notifications",
    audience: "business",
  });
  const customerProbeInbox = await request("/api/business/notifications", { session: customer.session });
  const memberProbeInbox = await request("/api/business/notifications", { session: other.session });
  const customerProbe = customerProbeInbox.payload.events.find((row) => row.id === perUserProbe.event.id);
  const memberProbe = memberProbeInbox.payload.events.find((row) => row.id === perUserProbe.event.id);
  check(Boolean(customerProbe && memberProbe), "one shared event is visible to both members of the business");
  const customerProbeRead = await request(`/api/business/notifications/${perUserProbe.event.id}/read`, {
    method: "POST",
    session: customer.session,
  });
  const memberProbeAfter = await request("/api/business/notifications", { session: other.session });
  check(
    customerProbeRead.status === 200 &&
      memberProbeAfter.payload.events.find((row) => row.id === perUserProbe.event.id)?.readAt === null,
    "one member's read does not mark a shared event read for the other member",
  );
  const memberProbeRead = await request(`/api/business/notifications/${perUserProbe.event.id}/read`, {
    method: "POST",
    session: other.session,
  });
  const customerProbeAfter = await request("/api/business/notifications", { session: customer.session });
  check(
    memberProbeRead.status === 200 &&
      Boolean(customerProbeAfter.payload.events.find((row) => row.id === perUserProbe.event.id)?.readAt) &&
      customerProbeAfter.payload.unread === customerProbeRead.payload.unread,
    "the other member's read is independent and keeps the first member's state",
  );

  const passwordChange = await request("/api/auth/password", {
    method: "POST",
    session: customer.session,
    body: {
      currentPassword: customerPassword,
      newPassword: "Noordside-Customer-Pass-2026-Updated!",
    },
  });
  check(passwordChange.status === 200, "the customer changes password through the real endpoint");
  const securityInbox = await request("/api/business/notifications", { session: customer.session });
  const securityEvent = (securityInbox.payload.events || []).find((row) => row.category === "security_event");
  check(Boolean(securityEvent), "a real password change creates a security notification");
  check(securityEvent?.url === "/os/#settings", "the security notification links to settings");
  const memberSecurityInbox = await request("/api/business/notifications", { session: other.session });
  check(
    !(memberSecurityInbox.payload.events || []).some((row) => row.id === securityEvent?.id),
    "a person-scoped security event stays out of another member's inbox",
  );

  evidence.notifications = {
    customerEvents: customerInbox.payload.events.length,
    ownerEvents: ownerInbox.payload.events.length,
    customerUnreadBefore: customerInbox.payload.unread,
    ownerUnread: ownerAfter.payload.unread,
    customerCategories: [...customerCategories].sort(),
    ownerCategories: [...ownerCategories].sort(),
    push: "No push endpoint is registered in this isolated run; delivery state is stored, not claimed.",
  };

  step("Result");
  evidence.finishedAt = new Date().toISOString();
  evidence.passed = passed;
  evidence.failed = failed;
  evidence.external = {
    ai: "mocked in process; no Groq or other provider was called",
    calendar: "mocked in process; no Google account or event was used",
    email: "mocked in process; no message was sent",
    n8n: "mocked in process at https://n8n.noordside.test; no live instance was contacted",
    database: "real Worker, real migrations, isolated in-memory D1",
  };
  evidence.customer = {
    name: "Noordside Barber",
    owner: "Noord de Vries",
    businessId: customer.businessId,
    requestId: customer.requestId,
    workspaceStatus: "active",
  };
  console.log(`\n${passed} passed, ${failed} failed.`);
  console.log("No real AI, Google, Resend, n8n or customer service was contacted.");
  if (failed) process.exitCode = 1;
}

function n8nDecisionResponseHasWorkflow(payload, expectedId) {
  const text = JSON.stringify(payload || {});
  return text.includes(expectedId);
}

await main();

/* Optional local browser evidence. The same in-memory database, real Worker
   and seeded customer remain in this process. No deployment is involved. */
if (process.argv.includes("--preview")) {
  const port = Number(process.env.PREVIEW_PORT) || 8799;
  const previewOrigin = `http://127.0.0.1:${port}`;
  const previewEnv = { ...env, APP_ORIGIN: previewOrigin };

  function previewCookies(response) {
    const setCookie = response.headers.get("set-cookie");
    if (!setCookie) return response;
    const headers = new Headers(response.headers);
    headers.set(
      "set-cookie",
      setCookie
        .replace(/__Host-avenoris_session=/g, "avenoris_session=")
        .replace(/;\s*Secure/gi, ""),
    );
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  }

  async function previewWorker(request) {
    let next = request;
    const cookie = request.headers.get("cookie") || "";
    if (cookie.includes("avenoris_session=")) {
      const headers = new Headers(request.headers);
      headers.set("cookie", cookie.replace(/(?<![-_])avenoris_session=/g, "__Host-avenoris_session="));
      next = new Request(request, { headers });
    }
    return previewCookies(await worker.fetch(next, previewEnv));
  }

  function osAsset(pathname) {
    if (!pathname.startsWith("/os/")) return null;
    const relative = pathname.slice("/os/".length);
    if (!relative || relative.includes("..")) return null;
    const file = new URL(relative, new URL("./os/", import.meta.url));
    const type =
      file.pathname.endsWith(".css")
        ? "text/css; charset=utf-8"
        : file.pathname.endsWith(".js")
          ? "text/javascript; charset=utf-8"
          : file.pathname.endsWith(".webmanifest")
            ? "application/manifest+json"
            : file.pathname.endsWith(".svg")
              ? "image/svg+xml"
              : file.pathname.endsWith(".png")
                ? "image/png"
                : file.pathname.endsWith(".woff2")
                  ? "font/woff2"
                  : "text/html; charset=utf-8";
    return new Response(Bun.file(fileURLToPath(file)), {
      headers: { "content-type": type, "cache-control": "no-store" },
    });
  }

  Bun.serve({
    hostname: "127.0.0.1",
    port,
    async fetch(request) {
      const url = new URL(request.url);
      if (url.pathname === "/" || url.pathname === "/os") {
        return Response.redirect(`${previewOrigin}/os/`, 302);
      }
      if (url.pathname === "/os/") {
        return new Response(Bun.file(fileURLToPath(new URL("./os/index.html", import.meta.url))), {
          headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
        });
      }
      const asset = osAsset(url.pathname);
      if (asset) return asset;
      return previewWorker(request);
    },
  });
  console.log(`\nPreview: ${previewOrigin}/os/`);
  console.log(`Customer login: noord@noordside.example / ${customerPassword}`);
  console.log(`Platform owner login: owner@avenoris.example / ${ownerPassword}`);
}
