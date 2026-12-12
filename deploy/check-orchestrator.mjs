import { readFileSync } from "node:fs";
import worker from "./worker.js";
import { LocalD1 } from "./tenant/local-d1.mjs";
import { TenantStore } from "./tenant/store.js";
import {
  hashPassword,
  randomToken,
  SESSION_TTL_SECONDS,
  sha256,
} from "./tenant/auth.js";
import { parseOrchestratorPlan } from "./tenant/orchestrator.js";
import { connectWithCredentials } from "./tenant/integrations.js";

const d1 = new LocalD1();
for (const file of [
  "0001_multitenant.sql",
  "0002_onboarding.sql",
  "0003_business_memory.sql",
  "0004_workflow_runs.sql",
  "0005_legacy_knowledge_permissions.sql",
  "0006_orchestrator.sql",
  "0007_platform.sql",
  "0008_agent_policy.sql", "0009_execution.sql", "0010_agent_center.sql",
  "0011_agent_daily_usage.sql",
  "0021_ai_budget.sql", "0022_ai_minute_budget.sql",
]) {
  d1.exec(readFileSync(new URL(`./db/migrations/${file}`, import.meta.url), "utf8"));
}
d1.exec("PRAGMA foreign_keys = ON");
const store = new TenantStore(d1);

const appOrigin = "https://avenoris.orchestrator.test";
const env = {
  DB: d1,
  APP_ORIGIN: appOrigin,
  EXECUTION_MODE: "inline",
  AI_PROVIDER: "cloudflare-workers-ai",
  CLOUDFLARE_ACCOUNT_ID: "fake-account",
  CLOUDFLARE_AI_TOKEN: "fake-provider-token",
  INTEGRATION_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
  AI_DISABLED_AGENTS: "",
};

let pass = 0;
function assert(condition, label) {
  if (!condition) throw new Error(`FAIL: ${label}`);
  pass += 1;
  console.log(`ok ${pass} - ${label}`);
}

let sequence = 0;
async function request(
  path,
  { method = "GET", body, cookie, csrf, origin = appOrigin, requestEnv = env } = {},
) {
  const headers = { origin, "cf-connecting-ip": `orchestrator-test-${++sequence}` };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (cookie) headers.cookie = cookie;
  if (csrf) headers["x-csrf-token"] = csrf;
  const response = await worker.fetch(
    new Request(`${appOrigin}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    requestEnv,
  );
  const payload = response.headers.get("content-type")?.includes("application/json")
    ? await response.json()
    : await response.text();
  return { response, payload };
}

const password = "Avenoris-Strong-Passphrase-2026!";
async function seedTenant({ email, name, businessName, industry }) {
  const userId = crypto.randomUUID();
  const businessId = crypto.randomUUID();
  const token = randomToken(32);
  const csrf = randomToken(32);
  const tokenHash = await sha256(token);
  const now = new Date().toISOString();
  const slug = `${businessName.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40)}-${businessId.slice(0, 8)}`;
  await store.createAccount({
    userId,
    email,
    displayName: name,
    passwordHash: await hashPassword(password),
    businessId,
    businessName,
    businessSlug: slug,
    industry,
    membershipId: crypto.randomUUID(),
    now,
    tokenHash,
    csrfToken: csrf,
    expiresAt: new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString(),
    agentIds: Array.from({ length: 7 }, () => crypto.randomUUID()),
  });
  return { userId, businessId, cookie: `__Host-avenoris_session=${token}`, csrf };
}

const a = await seedTenant({
  email: "orchestrator-a@avenoris.test",
  name: "Orchestrator Owner A",
  businessName: "Orchestrator Studio A",
  industry: "Professional Services",
});
const b = await seedTenant({
  email: "orchestrator-b@avenoris.test",
  name: "Orchestrator Owner B",
  businessName: "Orchestrator Studio B",
  industry: "E-commerce",
});
assert(a.businessId !== b.businessId, "two isolated tenants are provisioned");

const normalPlan = {
  summary: "Research the market, prepare positioning notes and summarize the handoff.",
  steps: [
    {
      agentKey: "research",
      title: "Market research",
      instruction: "Collect a concise, source-conscious market overview from the supplied goal.",
      dependsOn: [],
    },
    {
      agentKey: "sales",
      title: "Positioning notes",
      instruction: "Turn the research into positioning notes without claiming any external action.",
      dependsOn: [0],
    },
    {
      agentKey: "assistant",
      title: "Final brief",
      instruction: "Summarize the positioning notes into a final operator brief.",
      dependsOn: [1],
    },
  ],
};

const approvalPlan = {
  summary: "Draft a follow-up email and summarize it for the operator.",
  steps: [
    {
      agentKey: "sales",
      title: "Follow-up draft",
      instruction: "Draft a follow-up email to the prospect. Do not send it.",
      dependsOn: [],
    },
    {
      agentKey: "assistant",
      title: "Approval brief",
      instruction: "Summarize the follow-up draft into a short operator brief.",
      dependsOn: [0],
    },
  ],
};

let mode = "normal";
let providerCalls = [];
let sentEmails = [];
let lastPlan = normalPlan;
let invalidVerifierCalls = 0;
let slowStepStarted = null;
let releaseSlowStep = null;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const textUrl = String(url);
  let body = {};
  try {
    body = JSON.parse(init?.body || "{}");
  } catch {
    body = {};
  }
  const userContent = body.messages?.find((message) => message.role === "user")?.content || "";
  providerCalls.push({ url: textUrl, body, userContent });

  if (textUrl.includes("api.resend.com/domains")) {
    return new Response(JSON.stringify({ data: [] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }
  if (textUrl.includes("api.resend.com/emails")) {
    sentEmails.push(body);
    return new Response(JSON.stringify({ id: `email-${sentEmails.length}` }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }
  if (textUrl.includes("generativelanguage.googleapis.com")) {
    return new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: "Gemini cloud response." }] } }],
        usageMetadata: { promptTokenCount: 7, candidatesTokenCount: 3, totalTokenCount: 10 },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }
  if (userContent.includes("Create a delegated execution plan")) {
    if (mode === "plan-unavailable") {
      return new Response(JSON.stringify({ error: "provider down" }), {
        status: 500,
        headers: { "content-type": "application/json" },
      });
    }
    if (mode === "invalid-plan") {
      return new Response(JSON.stringify({ choices: [{ message: { content: "not a plan" } }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(
      JSON.stringify({ choices: [{ message: { content: JSON.stringify(lastPlan) } }] }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }
  if (userContent.includes("Verify whether")) {
    if (mode === "verify-unavailable") {
      return new Response(JSON.stringify({ error: "verifier down" }), {
        status: 500,
        headers: { "content-type": "application/json" },
      });
    }
    if (mode === "verify-invalid-once" && invalidVerifierCalls++ === 0) {
      return new Response(
        JSON.stringify({ choices: [{ message: { content: "not a verdict" } }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                pass: mode !== "verify-fail",
                summary:
                  mode === "verify-fail"
                    ? "The brief is missing a required deliverable."
                    : "The delivered work satisfies the goal.",
                issues: mode === "verify-fail" ? ["Missing deliverable."] : [],
              }),
            },
          },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }
  if (mode === "slow-step") {
    slowStepStarted?.();
    await new Promise((resolve) => {
      releaseSlowStep = resolve;
    });
    mode = "normal";
  }
  if (mode === "step-unavailable") {
    return new Response(JSON.stringify({ error: "provider down" }), {
      status: 500,
      headers: { "content-type": "application/json" },
    });
  }
  return new Response(
    JSON.stringify({
      choices: [{ message: { content: `Completed assignment. ${userContent.slice(0, 240)}` } }],
      usage: { prompt_tokens: 20, completion_tokens: 8, total_tokens: 28 },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
};

mode = "normal";
lastPlan = normalPlan;
const missingCsrf = await request("/api/business/orchestrations", {
  method: "POST",
  cookie: a.cookie,
  body: { goal: "Research a market and produce a final operator brief." },
});
assert(missingCsrf.response.status === 403, "starting an orchestration requires CSRF");

providerCalls = [];
const normal = await request("/api/business/orchestrations", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { goal: "Research a market, prepare positioning notes and summarize the handoff." },
});
assert(normal.response.status === 201, "owner can start a delegated orchestration");
assert(normal.payload.run.status === "completed", "the run completes after verification");
assert(normal.payload.run.steps.length === 3, "all three delegated steps are persisted");
assert(
  normal.payload.run.steps.every((step) => step.status === "completed" && step.output),
  "every delegated step has a real stored output",
);
assert(
  normal.payload.run.steps[1].dependsOn[0] === 0 && normal.payload.run.steps[2].dependsOn[0] === 1,
  "dependency order is stored and enforced",
);
assert(normal.payload.run.verification?.pass === true, "the independent verifier passes the run");
assert(
  normal.payload.run.output.includes("Verification passed"),
  "the completed output records the verification verdict",
);
assert(
  normal.payload.run.messages.filter((message) => message.kind === "delegation").length === 3 &&
    normal.payload.run.messages.filter((message) => message.kind === "result").length === 3 &&
    normal.payload.run.messages.some((message) => message.kind === "verification"),
  "delegation, result and verification messages are persisted",
);
assert(
  providerCalls.length === 5 &&
    providerCalls.every((call) => call.url.includes("/accounts/fake-account/ai/v1/chat/completions")),
  "one planner, three specialists and one verifier call reached the provider",
);
assert(
  providerCalls[0].body.messages[0].content.includes("Avenoris orchestrator planner") &&
    providerCalls[4].body.messages[0].content.includes("Avenoris verifier"),
  "planner and verifier use strict server-side system prompts",
);
assert(
  providerCalls.some((call) => call.userContent.includes("Market research")) &&
    providerCalls.some((call) => call.userContent.includes("Positioning notes")),
  "specialist calls carry their delegated assignments",
);
assert(
  providerCalls.some(
    (call) =>
      call.userContent.includes("Positioning notes") &&
      call.userContent.includes("Completed assignment."),
  ),
  "a later specialist receives its dependency's real output",
);
assert(
  providerCalls[4].userContent.includes("Market research") &&
    providerCalls[4].userContent.includes("Positioning notes"),
  "the verifier sees every completed step, not only the tail",
);
const usageRows = await store.listBusinessUsage(a.businessId, 20);
assert(usageRows.length === 5, "all five provider calls are recorded in tenant usage");
assert(
  usageRows.every((row) => row.orchestrator_run_id === normal.payload.run.id),
  "every provider call is attributed to the orchestration run",
);
const tasks = await store.listBusinessTasks(a.businessId, 20);
assert(tasks.length === 3 && tasks.every((task) => task.status === "completed"), "step tasks are durable");
const runId = normal.payload.run.id;

const bList = await request("/api/business/orchestrations", { cookie: b.cookie });
assert(bList.response.status === 200 && bList.payload.runs.length === 0, "tenant B sees no runs from tenant A");
const bDetail = await request(`/api/business/orchestrations/${runId}`, { cookie: b.cookie });
assert(bDetail.response.status === 404, "tenant B cannot read tenant A's run by id");
const aDetail = await request(`/api/business/orchestrations/${runId}`, { cookie: a.cookie });
assert(aDetail.response.status === 200 && aDetail.payload.run.id === runId, "owner can read only their run");
const aList = await request("/api/business/orchestrations", { cookie: a.cookie });
assert(
  aList.response.status === 200 &&
    aList.payload.runs.some((run) => run.id === runId && run.steps.length === 3),
  "the owner's list includes the complete persisted run",
);
assert(
  aList.payload.runs.every((run) => run.output === undefined && run.messages === undefined),
  "the list endpoint is compact by default",
);
const fullList = await request("/api/business/orchestrations?full=1", { cookie: a.cookie });
assert(
  fullList.payload.runs.some((run) => run.id === runId && run.output?.includes("Verification passed")),
  "the explicit full list preserves delivered output",
);

// A malformed verdict is retried once before it can fail the run.
mode = "verify-invalid-once";
lastPlan = normalPlan;
invalidVerifierCalls = 0;
const invalidVerdict = await request("/api/business/orchestrations", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { goal: "Research a market and retry an invalid verifier verdict." },
});
assert(
  invalidVerdict.payload.run.status === "completed",
  "a malformed verifier verdict is retried and can pass",
);
assert(
  providerCalls.filter((call) => call.userContent.includes("Verify whether")).length >= 2,
  "the malformed verdict caused a second real verifier call",
);

// A verifier veto must close the run as failed, not decorate it as complete.
mode = "verify-fail";
lastPlan = normalPlan;
const verifyFail = await request("/api/business/orchestrations", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { goal: "Research a market and prepare a verified operator brief." },
});
assert(verifyFail.response.status === 201, "a verifier veto is returned as a persisted run");
assert(verifyFail.payload.run.status === "failed", "a failed verification closes the run");
assert(
  verifyFail.payload.run.verification?.pass === false &&
    verifyFail.payload.run.error.includes("Verification failed"),
  "the verifier veto and reason are stored",
);
assert(
  verifyFail.payload.run.output.includes("Completed assignment"),
  "a vetoed run still preserves the delivered step work",
);

// Invalid plans never produce synthetic steps.
mode = "invalid-plan";
const invalidPlan = await request("/api/business/orchestrations", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { goal: "Research a market and prepare a brief." },
});
assert(invalidPlan.payload.run.status === "failed", "an invalid planner response fails the run");
assert(invalidPlan.payload.run.steps.length === 0, "no fabricated steps exist after an invalid plan");

// Provider outages are retried once for a step, then fail honestly.
mode = "step-unavailable";
lastPlan = normalPlan;
const stepFailure = await request("/api/business/orchestrations", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { goal: "Research a market and prepare a brief despite a provider outage." },
});
assert(stepFailure.payload.run.status === "failed", "a provider outage fails the run");
assert(
  stepFailure.payload.run.steps[0].attempts === 2 && stepFailure.payload.run.steps[1].status === "skipped",
  "a retryable step is attempted twice and later steps are marked skipped",
);

mode = "plan-unavailable";
const plannerOutage = await request("/api/business/orchestrations", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { goal: "Research a market while the planner is temporarily unavailable." },
});
assert(plannerOutage.payload.run.status === "failed", "a planner outage fails the run");
assert(
  providerCalls.filter((call) => call.userContent.includes("Create a delegated execution plan"))
    .length >= 2,
  "a retryable planner outage is retried once",
);

mode = "verify-unavailable";
lastPlan = normalPlan;
const verifierOutage = await request("/api/business/orchestrations", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { goal: "Research a market and prepare a brief while the verifier is unavailable." },
});
assert(
  verifierOutage.payload.run.status === "needs_review",
  "a verifier outage requires review rather than claiming success",
);
assert(
  verifierOutage.payload.run.verification?.pass === null,
  "the unavailable verdict is not presented as a pass",
);
mode = "normal";
const retriedVerification = await request(
  `/api/business/orchestrations/${verifierOutage.payload.run.id}/verify`,
  { method: "POST", cookie: a.cookie, csrf: a.csrf },
);
assert(
  retriedVerification.response.status === 200 &&
    retriedVerification.payload.run.status === "completed",
  "an owner can retry verification on a needs_review run",
);

// Approval pauses the DAG, and approval resumes it.
mode = "normal";
lastPlan = approvalPlan;
const approvalRun = await request("/api/business/orchestrations", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { goal: "Draft a follow-up email for a prospect and summarize it for approval." },
});
assert(approvalRun.payload.run.status === "needs_approval", "a sensitive step pauses the run");
assert(
  approvalRun.payload.run.steps[0].status === "needs_approval",
  "the sensitive step is in the approval state",
);
const approvalTask = (await store.listBusinessTasks(a.businessId, 20)).find(
  (task) => task.status === "needs_approval",
);
assert(Boolean(approvalTask), "the approval is exposed as a real task");
const foreignDecision = await request(`/api/business/tasks/${approvalTask.id}/decision`, {
  method: "POST",
  cookie: b.cookie,
  csrf: b.csrf,
  body: { decision: "approve" },
});
assert(foreignDecision.response.status === 404, "another tenant cannot decide the approval");
const callsBeforeApproval = providerCalls.length;
const approved = await request(`/api/business/tasks/${approvalTask.id}/decision`, {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { decision: "approve" },
});
assert(approved.response.status === 200, "an owner can approve a paused orchestration step");
assert(approved.payload.orchestration?.status === "completed", "approval resumes and verifies the run");
assert(providerCalls.length > callsBeforeApproval, "resume makes the remaining real provider calls");

// A crash after the task decision but before the resume must be recoverable
// through the dedicated resume endpoint, not by starting the goal again.
mode = "normal";
lastPlan = approvalPlan;
const stranded = await request("/api/business/orchestrations", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { goal: "Draft a third follow-up email and summarize it for approval." },
});
assert(stranded.payload.run.status === "needs_approval", "the recovery fixture pauses");
const strandedTask = (await store.listBusinessTasks(a.businessId, 20)).find(
  (task) => task.status === "needs_approval",
);
assert(Boolean(strandedTask), "the recovery fixture has a task");
await store.claimTaskDecision({
  id: strandedTask.id,
  businessId: a.businessId,
  status: "completed",
  output: "Approved message ready for delivery.",
  approval: { decision: "approve", by: a.userId },
  now: new Date().toISOString(),
});
const resumed = await request(`/api/business/orchestrations/${stranded.payload.run.id}/resume`, {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
});
assert(resumed.response.status === 200, "an interrupted approval run can be resumed");
assert(resumed.payload.run.status === "completed", "the resumed run finishes and verifies");
const duplicateResume = await request(`/api/business/orchestrations/${stranded.payload.run.id}/resume`, {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
});
assert(duplicateResume.response.status === 409, "a completed run cannot be resumed twice");

// Rejection must close the run without executing later steps.
mode = "normal";
lastPlan = approvalPlan;
const rejectRun = await request("/api/business/orchestrations", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { goal: "Draft another follow-up email and summarize it for approval." },
});
assert(rejectRun.payload.run.status === "needs_approval", "a second sensitive run pauses for approval");
const rejectTask = (await store.listBusinessTasks(a.businessId, 30)).find(
  (task) => task.status === "needs_approval",
);
const callsBeforeReject = providerCalls.length;
const rejected = await request(`/api/business/tasks/${rejectTask.id}/decision`, {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { decision: "reject" },
});
assert(rejected.response.status === 200, "an owner can reject a paused step");
assert(rejected.payload.orchestration?.status === "failed", "rejection closes the orchestration");
assert(providerCalls.length === callsBeforeReject, "rejection executes no later provider calls");

/* ---------------------------------------------------------------- step tools */

// A fresh tenant isolates the provider rate window used by this scenario.
const toolTenant = await seedTenant({
  email: "orchestrator-tools@avenoris.test",
  name: "Orchestrator Tools Owner",
  businessName: "Orchestrator Tools Studio",
  industry: "Professional Services",
});
await connectWithCredentials({
  platformStore: new (await import("./tenant/platform-store.js")).PlatformStore(d1),
  env,
  businessId: toolTenant.businessId,
  userId: toolTenant.userId,
  provider: "email_resend",
  credentials: { apiKey: "re_test_key", fromAddress: "owner@orchestrator.test" },
  now: new Date().toISOString(),
});
await d1
  .prepare(
    `INSERT INTO business_memory (id, business_id, title, content, kind, pinned, source, created_by, created_at, updated_at)
     VALUES (?, ?, 'Opening hours', 'Opening hours: the studio opens at 08:30 and closes at 17:00.', 'fact', 1, 'manual', ?, ?, ?)`,
  )
  .bind(crypto.randomUUID(), toolTenant.businessId, toolTenant.userId, new Date().toISOString(), new Date().toISOString())
  .run();

const toolPlan = {
  summary: "Check the business facts, draft a customer reply and send it after approval.",
  steps: [
    {
      agentKey: "research",
      title: "Business fact lookup",
      instruction: "Read the tenant's opening hours and summarize them.",
      dependsOn: [],
      tool: { name: "business.search", input: { query: "Opening hours" } },
    },
    {
      agentKey: "support",
      title: "Customer reply",
      instruction: "Draft a short reply confirming the opening hours for the customer.",
      dependsOn: [0],
      tool: {
        name: "email.send",
        input: {
          to: "customer@example.test",
          subject: "Our opening hours",
          text: "Thank you for your message. We are open from 08:30 to 17:00.",
        },
      },
    },
  ],
};

mode = "normal";
lastPlan = toolPlan;
const callsBeforeToolRun = providerCalls.length;
const toolRun = await request("/api/business/orchestrations", {
  method: "POST",
  cookie: toolTenant.cookie,
  csrf: toolTenant.csrf,
  body: { goal: "Check our business information and prepare a reply to a customer inquiry." },
});
assert(toolRun.response.status === 201, "a plan with per-step tools starts");
assert(toolRun.payload.run.status === "needs_approval", "a write tool pauses the plan for approval");
assert(toolRun.payload.run.steps[0].tool?.status === "completed", "an authorized read tool runs at step time");
assert(
  toolRun.payload.run.steps[0].tool?.result?.includes("08:30"),
  "the read tool result is persisted on the step",
);
assert(
  providerCalls
    .slice(callsBeforeToolRun)
    .some((call) => call.userContent.includes("08:30")),
  "the read tool observation reaches the specialist context",
);
assert(
  toolRun.payload.run.steps[1].tool?.status === "pending_approval",
  "the write tool is recorded as pending approval",
);
const toolApprovalId = toolRun.payload.run.steps[1].tool?.approvalTaskId;
assert(Boolean(toolApprovalId), "the write tool created its own approval task");
assert(sentEmails.length === 0, "no external write happens before approval");

const approvedTool = await request(`/api/business/tasks/${toolApprovalId}/decision`, {
  method: "POST",
  cookie: toolTenant.cookie,
  csrf: toolTenant.csrf,
  body: { decision: "approve" },
});
assert(approvedTool.response.status === 200, "the owner can approve the write tool");
assert(approvedTool.payload.tool?.status === "completed", "the approved tool executes");
assert(approvedTool.payload.orchestration?.status === "completed", "the plan resumes after the tool executes");
assert(sentEmails.length === 1, "the approved email is sent exactly once");
const completedToolRun = await request(
  `/api/business/orchestrations/${toolRun.payload.run.id}`,
  { cookie: toolTenant.cookie },
);
assert(
  completedToolRun.payload.run.steps[1].tool?.result?.includes("sent"),
  "the tool result is stored on the completed step",
);
assert(
  completedToolRun.payload.run.steps[1].tool?.status === "completed",
  "the tool record is completed after approval",
);
const duplicateDecision = await request(`/api/business/tasks/${toolApprovalId}/decision`, {
  method: "POST",
  cookie: toolTenant.cookie,
  csrf: toolTenant.csrf,
  body: { decision: "approve" },
});
assert(duplicateDecision.response.status === 409, "a decided tool approval cannot run twice");
assert(sentEmails.length === 1, "the duplicate decision sends no second email");
const executionCount = await d1
  .prepare(
    "SELECT COUNT(*) AS count FROM tool_executions WHERE business_id = ? AND tool = 'email.send' AND status = 'completed'",
  )
  .bind(toolTenant.businessId)
  .first();
assert(executionCount.count === 1, "exactly one completed tool execution is stored");

mode = "normal";
lastPlan = toolPlan;
const rejectedToolRun = await request("/api/business/orchestrations", {
  method: "POST",
  cookie: toolTenant.cookie,
  csrf: toolTenant.csrf,
  body: { goal: "Prepare another customer reply and wait for approval before sending." },
});
assert(rejectedToolRun.payload.run.status === "needs_approval", "the rejection fixture pauses");
const rejectedToolId = rejectedToolRun.payload.run.steps[1].tool?.approvalTaskId;
const rejectedTool = await request(`/api/business/tasks/${rejectedToolId}/decision`, {
  method: "POST",
  cookie: toolTenant.cookie,
  csrf: toolTenant.csrf,
  body: { decision: "reject" },
});
assert(rejectedTool.response.status === 200, "the owner can reject the write tool");
assert(rejectedTool.payload.orchestration?.status === "failed", "rejection closes the plan");
assert(sentEmails.length === 1, "rejection sends no email");

// Cancelling a run that is paused at a tool approval must close the underlying
// tool execution, not leave a pending action the UI still offers.
mode = "normal";
lastPlan = toolPlan;
const cancelPausedRun = await request("/api/business/orchestrations", {
  method: "POST",
  cookie: toolTenant.cookie,
  csrf: toolTenant.csrf,
  body: { goal: "Prepare a reply, then wait for approval before cancelling." },
});
assert(cancelPausedRun.payload.run.status === "needs_approval", "the cancellation fixture pauses at a write tool");
const cancelPausedTaskId = cancelPausedRun.payload.run.steps[1].tool?.approvalTaskId;
const cancelPaused = await request(
  `/api/business/orchestrations/${cancelPausedRun.payload.run.id}/cancel`,
  { method: "POST", cookie: toolTenant.cookie, csrf: toolTenant.csrf },
);
assert(cancelPaused.response.status === 200, "a paused tool approval can be cancelled");
const cancelledDetail = await request(
  `/api/business/orchestrations/${cancelPausedRun.payload.run.id}`,
  { cookie: toolTenant.cookie },
);
assert(cancelledDetail.payload.run.status === "cancelled", "cancellation wins over the pause");
assert(
  cancelledDetail.payload.run.steps[1].tool?.status === "denied",
  "the pending step tool is closed as denied",
);
assert(
  cancelledDetail.payload.run.steps[1].status === "skipped",
  "a cancelled approval step is no longer shown as waiting",
);
const cancelledToolRow = await d1
  .prepare("SELECT status FROM tool_executions WHERE business_id = ? AND approval_task_id = ?")
  .bind(toolTenant.businessId, cancelPausedTaskId)
  .first();
assert(cancelledToolRow?.status === "denied", "the underlying tool execution is denied, not left pending");
const cancelledTaskRow = await store.getTask(toolTenant.businessId, cancelPausedTaskId);
assert(cancelledTaskRow?.status === "failed", "the approval task is closed");
assert(sentEmails.length === 1, "cancelling a paused run sends no email");
const terminalCancel = await request(`/api/business/orchestrations/${toolRun.payload.run.id}/cancel`, {
  method: "POST",
  cookie: toolTenant.cookie,
  csrf: toolTenant.csrf,
});
assert(terminalCancel.response.status === 409, "a completed orchestration cannot be cancelled");
const completedApprovalTask = await store.getTask(toolTenant.businessId, toolApprovalId);
assert(
  completedApprovalTask?.status === "completed",
  "cancelling a completed run does not rewrite its approval task",
);

// Cancelling while a step's provider call is in flight must not resurrect the
// run or create a write approval after the owner cancelled it.
let slowStarted;
const slowStartedPromise = new Promise((resolve) => {
  slowStarted = resolve;
});
slowStepStarted = slowStarted;
mode = "slow-step";
lastPlan = {
  summary: "Draft and send a customer reply.",
  steps: [
    {
      agentKey: "support",
      title: "Draft after cancellation",
      instruction: "Draft a customer reply that requires sending.",
      dependsOn: [],
      tool: {
        name: "email.send",
        input: { to: "cancel@example.test", subject: "Cancelled", text: "Should not send." },
      },
    },
  ],
};
const pendingSlowRun = request("/api/business/orchestrations", {
  method: "POST",
  cookie: toolTenant.cookie,
  csrf: toolTenant.csrf,
  body: { goal: "Prepare a reply but cancel while the provider is still thinking." },
});
await slowStartedPromise;
const slowRow = await d1
  .prepare(
    "SELECT id FROM orchestrator_runs WHERE business_id = ? ORDER BY created_at DESC LIMIT 1",
  )
  .bind(toolTenant.businessId)
  .first();
const cancelledDuringCall = await request(`/api/business/orchestrations/${slowRow.id}/cancel`, {
  method: "POST",
  cookie: toolTenant.cookie,
  csrf: toolTenant.csrf,
  body: { reason: "Cancel during provider call" },
});
assert(cancelledDuringCall.response.status === 200, "an in-flight run can be cancelled");
releaseSlowStep?.();
const slowResult = await pendingSlowRun;
assert(slowResult.payload.run.status === "cancelled", "the late provider result does not overwrite cancellation");
const lateTool = await d1
  .prepare("SELECT status, approval_task_id FROM orchestrator_step_tools WHERE run_id = ?")
  .bind(slowRow.id)
  .first();
assert(lateTool.status === "denied" && lateTool.approval_task_id === null, "cancellation creates no write approval");
assert(sentEmails.length === 1, "no external write occurs after cancellation");
slowStepStarted = null;
releaseSlowStep = null;

mode = "normal";
lastPlan = {
  summary: "Attempt an unknown tool.",
  steps: [
    {
      agentKey: "research",
      title: "Unsafe lookup",
      instruction: "Try to use an unregistered tool.",
      dependsOn: [],
      tool: { name: "shell.exec", input: { command: "whoami" } },
    },
  ],
};
const unknownTool = await request("/api/business/orchestrations", {
  method: "POST",
  cookie: toolTenant.cookie,
  csrf: toolTenant.csrf,
  body: { goal: "Attempt an operation outside the registered tool catalog." },
});
assert(unknownTool.payload.run.status === "failed", "an unknown tool fails the plan");
assert(
  /unknown tool/i.test(unknownTool.payload.run.error || ""),
  "the unknown tool is rejected before any task runs",
);

lastPlan = {
  summary: "Attempt an unauthorized tool.",
  steps: [
    {
      agentKey: "research",
      title: "Unauthorized send",
      instruction: "Try to send email without the permission.",
      dependsOn: [],
      tool: {
        name: "email.send",
        input: { to: "x@example.test", subject: "x", text: "x" },
      },
    },
  ],
};
const unauthorizedTool = await request("/api/business/orchestrations", {
  method: "POST",
  cookie: toolTenant.cookie,
  csrf: toolTenant.csrf,
  body: { goal: "Attempt to send from an agent without the email permission." },
});
assert(unauthorizedTool.payload.run.status === "failed", "an unauthorized tool fails the plan");
assert(
  /not permitted/i.test(unauthorizedTool.payload.run.error || ""),
  "the tool permission policy rejects the plan",
);

// Concurrent plans and duplicate decisions must not leak tenant state or run a
// tool twice.
lastPlan = normalPlan;
const concurrent = await Promise.all(
  ["Concurrent plan one for the salon.", "Concurrent plan two for the salon."].map((goal) =>
    request("/api/business/orchestrations", {
      method: "POST",
      cookie: toolTenant.cookie,
      csrf: toolTenant.csrf,
      body: { goal },
    }),
  ),
);
assert(
  concurrent.every((entry) => entry.payload.run.status === "completed"),
  "concurrent orchestrations both complete",
);
assert(
  concurrent[0].payload.run.id !== concurrent[1].payload.run.id,
  "concurrent orchestrations have separate durable runs",
);

// The parser rejects cycles, forward references and unprovisioned agents before
// any task or provider call is made.
for (const [label, plan] of [
  ["forward dependency", { steps: [{ agentKey: "research", title: "A", instruction: "Collect useful work.", dependsOn: [1] }, { agentKey: "assistant", title: "B", instruction: "Summarize useful work.", dependsOn: [] }] }],
  ["self dependency", { steps: [{ agentKey: "research", title: "A", instruction: "Collect useful work.", dependsOn: [0] }] }],
  ["unprovisioned agent", { steps: [{ agentKey: "attacker", title: "A", instruction: "Collect useful work.", dependsOn: [] }] }],
]) {
  let threw = false;
  try {
    parseOrchestratorPlan(JSON.stringify(plan), new Set(["research", "assistant"]));
  } catch {
    threw = true;
  }
  assert(threw, `the plan validator rejects a ${label}`);
}

console.log(`\n${pass} orchestrator checks passed.`);
globalThis.fetch = realFetch;