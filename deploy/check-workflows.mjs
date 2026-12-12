import { readFileSync } from "node:fs";
import worker from "./worker.js";
import { LocalD1 } from "./tenant/local-d1.mjs";
import { TenantStore } from "./tenant/store.js";
import { recoverWorkflow } from "./tenant/workflow-runner.js";
import {
  hashPassword,
  randomToken,
  SESSION_TTL_SECONDS,
  sha256,
} from "./tenant/auth.js";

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

const appOrigin = "https://avenoris.workflow.test";
const env = {
  DB: d1,
  APP_ORIGIN: appOrigin,
  EXECUTION_MODE: "inline",
  CLOUDFLARE_ACCOUNT_ID: "fake-account",
  CLOUDFLARE_AI_TOKEN: "fake-provider-token",
  AI_DISABLED_AGENTS: "",
  AI_CACHE_TTL_SECONDS: "0",
};

let providerCalls = 0;
let lastProviderBody = null;
const providerBodies = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (_url, init) => {
  providerCalls += 1;
  try {
    lastProviderBody = JSON.parse(init?.body || "{}");
    providerBodies.push(lastProviderBody);
  } catch {
    lastProviderBody = null;
    providerBodies.push(null);
  }
  return new Response(
    JSON.stringify({
      choices: [{ message: { content: `Workflow output ${providerCalls}.` } }],
      usage: { prompt_tokens: 20, completion_tokens: 8, total_tokens: 28 },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
};

let sequence = 0;
let passed = 0;
function assert(condition, label) {
  if (!condition) throw new Error(`FAIL: ${label}`);
  passed += 1;
  console.log(`ok ${passed} - ${label}`);
}

async function request(
  path,
  { method = "GET", body, cookie, csrf, origin = appOrigin, requestEnv = env } = {},
) {
  const headers = { origin, "cf-connecting-ip": `workflow-test-${++sequence}` };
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
  const setCookie = response.headers.get("set-cookie");
  const payload = response.headers.get("content-type")?.includes("application/json")
    ? await response.json()
    : await response.text();
  return { response, payload, setCookie };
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
  return {
    userId,
    businessId,
    email,
    cookie: `__Host-avenoris_session=${token}`,
    csrf,
  };
}

const a = await seedTenant({
  email: "workflow-a@avenoris.test",
  name: "Workflow Owner A",
  businessName: "Workflow Studio A",
  industry: "Professional Services",
});
const b = await seedTenant({
  email: "workflow-b@avenoris.test",
  name: "Workflow Owner B",
  businessName: "Workflow Studio B",
  industry: "E-commerce",
});
assert(a.businessId !== b.businessId, "two independent tenants are provisioned");

const empty = await request("/api/business/workflows", { cookie: a.cookie });
assert(empty.response.status === 200, "owner can read the workflow surface");
assert(empty.payload.workflows.length === 0, "a new tenant has no workflows");
assert(empty.payload.templates.length === 3, "three real workflow templates are exposed");

const invalidNoCsrf = await request("/api/business/workflows", {
  method: "POST",
  cookie: a.cookie,
  body: { templateId: "client-follow-up" },
});
assert(invalidNoCsrf.response.status === 403, "workflow creation requires CSRF");

const install = await request("/api/business/workflows", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { templateId: "client-follow-up" },
});
assert(install.response.status === 201, "owner can install a workflow template");
assert(install.payload.workflow.steps.length === 3, "the template stores three ordered steps");
const templateWorkflowId = install.payload.workflow.id;

const invalidAgent = await request("/api/business/workflows", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {
    name: "Bad agent",
    steps: [{ agentKey: "attacker", title: "Bad", instruction: "Do something invalid." }],
  },
});
assert(invalidAgent.response.status === 400, "a workflow cannot use an unprovisioned agent");

const tooMany = await request("/api/business/workflows", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {
    name: "Too long",
    steps: Array.from({ length: 7 }, (_, index) => ({
      agentKey: "research",
      title: `Step ${index + 1}`,
      instruction: "Collect a distinct piece of verified information.",
    })),
  },
});
assert(tooMany.response.status === 400, "workflow steps are capped at six");

const memory = await request("/api/business/memory", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {
    title: "Workflow knowledge",
    content: "Every workflow must mention the winter campaign.",
    kind: "preference",
    pinned: true,
  },
});
assert(memory.response.status === 201, "workflow tenant knowledge is stored");

const providerBefore = providerCalls;
const bodyStart = providerBodies.length;
const runTemplate = await request(
  `/api/business/workflows/${templateWorkflowId}/run`,
  {
    method: "POST",
    cookie: a.cookie,
    csrf: a.csrf,
    body: { input: "Prepare the January client follow-up." },
  },
);
assert(runTemplate.response.status === 200, "a workflow run returns a durable result");
assert(runTemplate.payload.run.status === "completed", "a safe workflow completes");
assert(
  runTemplate.payload.run.steps.length === 3 &&
    runTemplate.payload.run.steps.every((step) => step.status === "completed"),
  "every workflow step is persisted as completed",
);
assert(
  providerCalls - providerBefore === 3,
  "each workflow step made exactly one real provider call",
);
assert(
  JSON.stringify(providerBodies[bodyStart] || {}).includes("Prepare the January client follow-up."),
  "workflow input reaches the first provider request",
);
assert(
  JSON.stringify(providerBodies[bodyStart + 1] || {}).includes("Workflow output 1."),
  "the second step receives the first step's real output",
);
assert(
  ["### Review the client", "### Draft the follow-up", "### Next internal actions"].every((heading) =>
    runTemplate.payload.run.output.includes(heading),
  ),
  "the completed run output contains every step",
);
assert(
  JSON.stringify(lastProviderBody || {}).includes("Workflow knowledge"),
  "tenant knowledge is injected into workflow step prompts",
);
const taskRows = await d1
  .prepare("SELECT COUNT(*) AS count FROM tasks WHERE business_id = ?")
  .bind(a.businessId)
  .first();
assert(taskRows.count === 3, "workflow steps create real tenant tasks");
const runRows = await d1
  .prepare("SELECT status FROM workflow_runs WHERE business_id = ?")
  .bind(a.businessId)
  .all();
assert(runRows.results.length === 1, "one workflow run is stored");

const staleRunId = crypto.randomUUID();
const staleTaskId = crypto.randomUUID();
const staleStepId = crypto.randomUUID();
const staleAgent = await d1
  .prepare("SELECT id, agent_key FROM agents WHERE business_id = ? ORDER BY agent_key LIMIT 1")
  .bind(a.businessId)
  .first();
await d1
  .prepare(
    `INSERT INTO workflow_runs
      (id, business_id, workflow_id, status, input_text, created_at, updated_at)
     VALUES (?, ?, ?, 'running', '', '2020-01-01T00:00:00.000Z', '2020-01-01T00:00:00.000Z')`,
  )
  .bind(staleRunId, a.businessId, templateWorkflowId)
  .run();
await d1
  .prepare(
    `INSERT INTO tasks
      (id, business_id, user_id, agent_id, title, status, prompt, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'Stale task', 'running', 'Stale prompt', '2020-01-01T00:00:00.000Z', '2020-01-01T00:00:00.000Z')`,
  )
  .bind(staleTaskId, a.businessId, a.userId, staleAgent.id)
  .run();
await d1
  .prepare(
    `INSERT INTO workflow_run_steps
      (id, run_id, business_id, step_index, agent_key, title, instruction, status, task_id, created_at, updated_at)
     VALUES (?, ?, ?, 0, ?, 'Stale step', 'Stale instruction', 'running', ?, '2020-01-01T00:00:00.000Z', '2020-01-01T00:00:00.000Z')`,
  )
  .bind(staleStepId, staleRunId, a.businessId, staleAgent.agent_key, staleTaskId)
  .run();
const swept = await request("/api/business/workflows", { cookie: a.cookie });
const staleRun = swept.payload.runs.find((run) => run.id === staleRunId);
assert(
  staleRun?.status === "failed" && /interrupted/.test(staleRun?.error || ""),
  "a run left running by an interrupted Worker is closed honestly",
);
const staleStep = await d1
  .prepare("SELECT status FROM workflow_run_steps WHERE id = ?")
  .bind(staleStepId)
  .first();
const staleTask = await d1
  .prepare("SELECT status FROM tasks WHERE id = ?")
  .bind(staleTaskId)
  .first();
assert(
  staleStep.status === "failed" && staleTask.status === "failed",
  "stale cleanup closes the run's step and task together",
);
const staleAudit = await d1
  .prepare("SELECT action FROM audit_log WHERE target_id = ? AND action = 'workflow.run_stale_closed'")
  .bind(staleRunId)
  .first();
assert(Boolean(staleAudit), "stale cleanup writes an audit trail");

// Durable workflow.watch recovery resumes after the last completed step and
// preserves the earlier output. It never invents a second task for step 0.
const recoveryTenant = await seedTenant({
  email: "recovery@workflow.test",
  name: "Recovery Owner",
  businessName: "Recovery Studio",
  industry: "Other",
});
const recoveryWorkflowId = crypto.randomUUID();
const recoveryDefinition = {
  steps: [
    { agentKey: "research", title: "Recovered first step", instruction: "Collect facts." },
    { agentKey: "support", title: "Recovered second step", instruction: "Write the reply." },
  ],
};
await store.createBusinessWorkflow({
  id: recoveryWorkflowId,
  businessId: recoveryTenant.businessId,
  name: "Recovery workflow",
  steps: recoveryDefinition.steps,
  now: new Date().toISOString(),
});
const recoveryRunId = crypto.randomUUID();
const recoveryTaskId = crypto.randomUUID();
const recoveryStepId = crypto.randomUUID();
const recoveryAgent = await d1
  .prepare("SELECT id, agent_key FROM agents WHERE business_id = ? AND agent_key = 'research' LIMIT 1")
  .bind(recoveryTenant.businessId)
  .first();
const recoveryStepCount = recoveryDefinition.steps.length;
await d1
  .prepare(
    `INSERT INTO workflow_runs
      (id, business_id, workflow_id, status, input_text, started_by, created_at, updated_at)
     VALUES (?, ?, ?, 'running', 'Recover this run', ?, '2020-01-01T00:00:00.000Z', '2020-01-01T00:00:00.000Z')`,
  )
  .bind(recoveryRunId, recoveryTenant.businessId, recoveryWorkflowId, recoveryTenant.userId)
  .run();
await d1
  .prepare(
    `INSERT INTO tasks
      (id, business_id, user_id, agent_id, title, status, prompt, output, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'completed', 'Completed step', 'Recovered prior output', '2020-01-01T00:00:00.000Z', '2020-01-01T00:00:00.000Z')`,
  )
  .bind(recoveryTaskId, recoveryTenant.businessId, recoveryTenant.userId, recoveryAgent.id, recoveryDefinition.steps[0].title)
  .run();
await d1
  .prepare(
    `INSERT INTO workflow_run_steps
      (id, run_id, business_id, step_index, agent_key, title, instruction, status, output, task_id, created_at, updated_at)
     VALUES (?, ?, ?, 0, ?, ?, ?, 'completed', 'Recovered prior output', ?, '2020-01-01T00:00:00.000Z', '2020-01-01T00:00:00.000Z')`,
  )
  .bind(
    recoveryStepId,
    recoveryRunId,
    recoveryTenant.businessId,
    recoveryDefinition.steps[0].agentKey,
    recoveryDefinition.steps[0].title,
    recoveryDefinition.steps[0].instruction,
    recoveryTaskId,
  )
  .run();
const recoveryCallsBefore = providerCalls;
let recoveryAiCalls = 0;
const recovered = await recoverWorkflow({
  store,
  env,
  businessId: recoveryTenant.businessId,
  runId: recoveryRunId,
  executeBusinessAi: async (input) => {
    recoveryAiCalls += 1;
    assert(
      input.context.includes("Recovered prior output"),
      "workflow recovery passes the completed step output forward",
    );
    return {
      ok: true,
      output: `Recovered step ${providerCalls + 1}`,
      requestId: crypto.randomUUID(),
      provider: "fake",
      model: "fake-model",
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
      latencyMs: 1,
    };
  },
});
const recoverySteps = await d1
  .prepare("SELECT COUNT(*) AS count FROM workflow_run_steps WHERE run_id = ?")
  .bind(recoveryRunId)
  .first();
const recoveryRun = await d1
  .prepare("SELECT status FROM workflow_runs WHERE id = ?")
  .bind(recoveryRunId)
  .first();
assert(recovered.recovered === true, "a stale workflow run is claimed and resumed");
assert(recoveryRun.status === "completed", "a resumed workflow reaches completion");
assert(
  Number(recoverySteps.count) === recoveryStepCount &&
    recoveryAiCalls === recoveryStepCount - 1 &&
    providerCalls === recoveryCallsBefore,
  "recovery continues after the last step instead of replaying it",
);

const interruptedRunId = crypto.randomUUID();
await d1
  .prepare(
    `INSERT INTO workflow_runs
      (id, business_id, workflow_id, status, input_text, started_by, created_at, updated_at)
     VALUES (?, ?, ?, 'running', 'Interrupted run', ?, '2020-01-01T00:00:00.000Z', '2020-01-01T00:00:00.000Z')`,
  )
  .bind(interruptedRunId, recoveryTenant.businessId, recoveryWorkflowId, recoveryTenant.userId)
  .run();
await d1
  .prepare(
    `INSERT INTO workflow_run_steps
      (id, run_id, business_id, step_index, agent_key, title, instruction, status, created_at, updated_at)
     VALUES (?, ?, ?, 0, ?, 'In-flight step', 'Interrupted', 'running', '2020-01-01T00:00:00.000Z', '2020-01-01T00:00:00.000Z')`,
  )
  .bind(crypto.randomUUID(), interruptedRunId, recoveryTenant.businessId, recoveryDefinition.steps[0].agentKey)
  .run();
const interruptedCallsBefore = providerCalls;
const interrupted = await recoverWorkflow({
  store,
  env,
  businessId: recoveryTenant.businessId,
  runId: interruptedRunId,
  executeBusinessAi: async () => {
    throw new Error("must not be called for an in-flight step");
  },
});
const interruptedRun = await d1
  .prepare("SELECT status, error FROM workflow_runs WHERE id = ?")
  .bind(interruptedRunId)
  .first();
assert(
  interrupted.recovered === false && interrupted.reason === "incomplete_step",
  "recovery refuses to replay a step that was in flight",
);
assert(
  interruptedRun.status === "failed" && /interrupted/i.test(interruptedRun.error || ""),
  "an unrecoverable in-flight workflow is closed honestly",
);
assert(providerCalls === interruptedCallsBefore, "an in-flight step makes no duplicate provider call");

const crossList = await request("/api/business/workflows", { cookie: b.cookie });
assert(
  crossList.payload.workflows.length === 0 && crossList.payload.runs.length === 0,
  "another tenant cannot see A's workflows or runs",
);
const crossRun = await request(`/api/business/workflows/${templateWorkflowId}/run`, {
  method: "POST",
  cookie: b.cookie,
  csrf: b.csrf,
  body: {},
});
assert(crossRun.response.status === 404, "another tenant cannot run A's workflow");

const approvalWorkflow = await request("/api/business/workflows", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {
    name: "Approval pipeline",
    steps: [
      {
        agentKey: "research",
        title: "Collect facts",
        instruction: "Collect the verified facts needed for the customer note.",
      },
      {
        agentKey: "support",
        title: "Send customer update",
        instruction: "Send the customer the approved update and confirm receipt.",
      },
    ],
  },
});
assert(approvalWorkflow.response.status === 201, "a custom multi-step workflow is accepted");
const approvalWorkflowId = approvalWorkflow.payload.workflow.id;
const approvalRun = await request(`/api/business/workflows/${approvalWorkflowId}/run`, {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {},
});
assert(approvalRun.response.status === 200, "a sensitive workflow starts");
assert(
  approvalRun.payload.run.status === "needs_approval",
  "a sensitive step pauses the whole run",
);
const pendingStep = approvalRun.payload.run.steps.find(
  (step) => step.status === "needs_approval",
);
assert(Boolean(pendingStep?.taskId), "the paused step links to a real approval task");

const rejectRun = await request(`/api/business/tasks/${pendingStep.taskId}/decision`, {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { decision: "reject" },
});
assert(rejectRun.response.status === 200, "owner can reject a workflow step");
assert(rejectRun.payload.workflow?.status === "failed", "rejection closes the workflow run");
const rejectedStep = await d1
  .prepare("SELECT status FROM workflow_run_steps WHERE id = ?")
  .bind(pendingStep.id)
  .first();
assert(rejectedStep.status === "failed", "the rejected step is persisted as failed");

const resumeWorkflow = await request("/api/business/workflows", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {
    name: "Resume pipeline",
    steps: [
      {
        agentKey: "research",
        title: "Collect facts",
        instruction: "Collect the verified facts needed for the customer note.",
      },
      {
        agentKey: "support",
        title: "Send customer update",
        instruction: "Send the customer the approved update and confirm receipt.",
      },
      {
        agentKey: "operations",
        title: "Close the loop",
        instruction: "Record the internal next action after the customer note.",
      },
    ],
  },
});
const resumeRun = await request(
  `/api/business/workflows/${resumeWorkflow.payload.workflow.id}/run`,
  { method: "POST", cookie: a.cookie, csrf: a.csrf, body: {} },
);
const paused = resumeRun.payload.run.steps.find((step) => step.status === "needs_approval");
assert(Boolean(paused), "the three-step workflow pauses at the sensitive middle step");
const approveRun = await request(`/api/business/tasks/${paused.taskId}/decision`, {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { decision: "approve" },
});
assert(approveRun.response.status === 200, "owner can approve a workflow step");
assert(
  approveRun.payload.workflow?.status === "completed",
  "approval resumes and completes the remaining steps",
);
const resumed = await d1
  .prepare(
    "SELECT step_index, status FROM workflow_run_steps WHERE run_id = ? ORDER BY step_index",
  )
  .bind(approveRun.payload.workflow.id)
  .all();
assert(
  resumed.results.length === 3 && resumed.results.every((row) => row.status === "completed"),
  "approval resume persists every step as completed",
);
const resumedRun = await request("/api/business/workflows", { cookie: a.cookie });
const approvedRunView = resumedRun.payload.runs.find(
  (run) => run.id === approveRun.payload.workflow.id,
);
assert(
  ["### Collect facts", "### Send customer update", "### Close the loop"].every((heading) =>
    (approvedRunView?.output || "").includes(heading),
  ),
  "the approved step's output is preserved in the final run",
);
assert(
  Boolean(approvedRunView?.workflowName) && approvedRunView.steps.length === 3,
  "run history exposes the workflow name and all step output",
);

// Existing memberships predate business knowledge. Simulate one, apply the
// additive migration, and prove the owner can read and write without a
// permission widening anywhere else.
const migrationRecord = await d1
  .prepare("SELECT version FROM schema_migrations WHERE version = '0005_legacy_knowledge_permissions'")
  .first();
assert(Boolean(migrationRecord), "the legacy grant migration registers its version");

const legacy = await seedTenant({
  email: "workflow-legacy@avenoris.test",
  name: "Legacy Owner",
  businessName: "Legacy Studio",
  industry: "Professional Services",
});
const legacyPermissions = [
  "overview.read",
  "agents.read",
  "agents.manage",
  "tasks.read",
  "workflows.read",
  "activity.read",
  "team.manage",
  "settings.manage",
  "usage.read",
  "ai.execute",
];
await d1
  .prepare("UPDATE business_memberships SET permissions_json = ? WHERE business_id = ?")
  .bind(JSON.stringify(legacyPermissions), legacy.businessId)
  .run();
const stillBlocked = await request("/api/business/memory", { cookie: legacy.cookie });
assert(stillBlocked.response.status === 403, "a pre-migration membership is blocked until migrated");
d1.exec(readFileSync(new URL("./db/migrations/0005_legacy_knowledge_permissions.sql", import.meta.url), "utf8"));
const legacyRead = await request("/api/business/memory", { cookie: legacy.cookie });
assert(legacyRead.response.status === 200, "migration restores knowledge reads for existing owners");
const legacyWrite = await request("/api/business/memory", {
  method: "POST",
  cookie: legacy.cookie,
  csrf: legacy.csrf,
  body: { title: "Legacy fact", content: "This existing owner can now store knowledge.", kind: "fact" },
});
assert(legacyWrite.response.status === 201, "migration restores knowledge writes for existing owners");
const legacyMe = await request("/api/auth/me", { cookie: legacy.cookie });
const legacyGranted = legacyMe.payload.activeBusiness?.permissions || [];
assert(
  legacyGranted.filter((permission) => permission === "memory.read").length === 1 &&
    legacyGranted.filter((permission) => permission === "memory.write").length === 1 &&
    legacyGranted.length === legacyPermissions.length + 2,
  "the migration adds exactly the two knowledge permissions, without duplicates",
);

// Platform-owner decisions must resume a workflow run just like a tenant owner.
await d1
  .prepare("UPDATE users SET platform_role = 'platform_owner' WHERE id = ?")
  .bind(a.userId)
  .run();
const platformCallsBefore = providerCalls;
const platformWorkflow = await request("/api/business/workflows", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {
    name: "Platform approval pipeline",
    steps: [
      { agentKey: "research", title: "Gather context", instruction: "Gather the verified context for this internal note." },
      { agentKey: "support", title: "Send the note", instruction: "Send the approved note to the customer and confirm it." },
      { agentKey: "operations", title: "Final internal step", instruction: "Record the internal follow-up after the customer note." },
    ],
  },
});
const platformRun = await request(
  `/api/business/workflows/${platformWorkflow.payload.workflow.id}/run`,
  { method: "POST", cookie: a.cookie, csrf: a.csrf, body: {} },
);
const platformPause = platformRun.payload.run.steps.find((step) => step.status === "needs_approval");
const decisionBody = { decision: "approve" };
const [platformDecision, platformDuplicate] = await Promise.all([
  request(`/api/owner/businesses/${a.businessId}/tasks/${platformPause.taskId}/decision`, {
    method: "POST",
    cookie: a.cookie,
    csrf: a.csrf,
    body: decisionBody,
  }),
  request(`/api/owner/businesses/${a.businessId}/tasks/${platformPause.taskId}/decision`, {
    method: "POST",
    cookie: a.cookie,
    csrf: a.csrf,
    body: decisionBody,
  }),
]);
assert(
  [platformDecision.response.status, platformDuplicate.response.status].sort().join(",") === "200,409",
  "concurrent approvals allow exactly one decision",
);
const platformWinner = platformDecision.response.status === 200 ? platformDecision : platformDuplicate;
assert(
  platformWinner.payload.workflow?.status === "completed",
  "platform approval resumes and completes the workflow run",
);
assert(
  providerCalls - platformCallsBefore === 3,
  "a double approval executes the remaining step only once",
);
const platformRuns = await request("/api/business/workflows", { cookie: a.cookie });
const platformRunView = platformRuns.payload.runs.find((run) => run.id === platformRun.payload.run.id);
assert(
  platformRunView?.output?.includes("### Final internal step") &&
    platformRunView.steps.every((step) => step.status === "completed"),
  "the step after a platform approval really executes",
);

const usageRows = await d1
  .prepare("SELECT COUNT(*) AS count FROM ai_usage WHERE business_id = ?")
  .bind(a.businessId)
  .first();
assert(
  usageRows.count === 11,
  `every provider call, including approval pauses, writes AI usage (${usageRows.count} rows for ${providerCalls} provider calls)`,
);

// A fresh tenant starts with an empty bucket. The key is shared per business, so
// three six-step runs consume 18 of the 20/minute allowance and the fourth fails
// after two calls, proving the limit is shared across runs rather than per run.
const rateTenant = await seedTenant({
  email: "workflow-rate@avenoris.test",
  name: "Rate Owner",
  businessName: "Rate Studio",
  industry: "Professional Services",
});
const rateWorkflow = await request("/api/business/workflows", {
  method: "POST",
  cookie: rateTenant.cookie,
  csrf: rateTenant.csrf,
  body: {
    name: "Six step limit check",
    steps: Array.from({ length: 6 }, (_, index) => ({
      agentKey: "research",
      title: `Safe step ${index + 1}`,
      instruction: `Summarize public information for safe step ${index + 1} without contacting anyone.`,
    })),
  },
});
const rateCallsBefore = providerCalls;
const rateRuns = [];
for (let index = 0; index < 4; index += 1) {
  rateRuns.push(
    await request(`/api/business/workflows/${rateWorkflow.payload.workflow.id}/run`, {
      method: "POST",
      cookie: rateTenant.cookie,
      csrf: rateTenant.csrf,
      body: {},
    }),
  );
}
assert(
  rateRuns.slice(0, 3).every((run) => run.payload.run?.status === "completed"),
  "three six-step runs stay within the tenant AI limit",
);
assert(
  rateRuns[3].payload.run?.status === "failed" &&
    /Too many AI requests/.test(rateRuns[3].payload.run?.error || "") &&
    providerCalls - rateCallsBefore === 20,
  "separate runs share the tenant AI rate limit",
);
const failedAudit = await d1
  .prepare(
    "SELECT actor_user_id FROM audit_log WHERE action = 'workflow.run_failed' AND business_id = ? ORDER BY created_at DESC LIMIT 1",
  )
  .bind(rateTenant.businessId)
  .first();
assert(
  failedAudit?.actor_user_id === rateTenant.userId,
  "a failed workflow audit is attributed to the run starter",
);

const unauthorized = await request("/api/business/workflows");
assert(unauthorized.response.status === 401, "workflow reads require a session");
const noCsrfRun = await request(`/api/business/workflows/${templateWorkflowId}/run`, {
  method: "POST",
  cookie: a.cookie,
  body: {},
});
assert(noCsrfRun.response.status === 403, "workflow runs require CSRF");

globalThis.fetch = realFetch;
console.log(
  `\n${passed} workflow checks passed. D1 was local SQLite; the AI provider was fake and no network call was made.`,
);
