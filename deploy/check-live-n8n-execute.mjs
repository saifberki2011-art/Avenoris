/*
 * Live execution check against the real n8n instance.
 *
 * Nothing is mocked: the Worker talks to https://n8n.avenoris.tech with the
 * key in secrets/n8n-api-key.txt. It creates two harmless workflows (a Manual
 * Trigger and a Webhook Trigger), runs both through the approval flow, reads
 * the real execution status, then deletes the workflows. n8n removes their
 * executions with the workflow; the key has no execution:delete scope (403).
 * A failure still sweeps temporary workflows by name in the finally block.
 *
 *   bun deploy/check-live-n8n-execute.mjs
 *   AVENORIS_WORKER=../build/deploy/worker.js bun deploy/check-live-n8n-execute.mjs
 *
 * The second form runs the same checks through the production bundle. This is
 * not part of `bun run check`: it needs network access and a real key.
 */
import { readFileSync } from "node:fs";
const worker = (await import(process.env.AVENORIS_WORKER || "./worker.js")).default;
console.log(`worker under test: ${process.env.AVENORIS_WORKER ? "production bundle" : "source module"}`);
import { LocalD1 } from "./tenant/local-d1.mjs";
import { TenantStore } from "./tenant/store.js";
import { hashPassword, randomToken, SESSION_TTL_SECONDS, sha256 } from "./tenant/auth.js";

const baseUrl = "https://n8n.avenoris.tech";
const apiOrigin = "https://live-n8n-execute.test";
const apiKey = readFileSync(new URL("../secrets/n8n-api-key.txt", import.meta.url), "utf8")
  .replace(/^[\s\u200b-\u200f\u2060\ufeff]+|[\s\u200b-\u200f\u2060\ufeff]+$/g, "");
if (!apiKey) throw new Error("secrets/n8n-api-key.txt is empty");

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
  "0012_owner_secrets.sql",
  "0013_assistant_control_mode.sql",
  "0014_assistant_attachments.sql",
  "0015_automations_push.sql",
  "0016_scheduler_source.sql",
  "0017_n8n_sync_metrics.sql",
  "0018_prospects_notifications.sql",
];
const d1 = new LocalD1();
for (const file of migrations) {
  d1.exec(readFileSync(new URL(`./db/migrations/${file}`, import.meta.url), "utf8"));
}
d1.exec("PRAGMA foreign_keys = ON");
const store = new TenantStore(d1);
const env = {
  DB: d1,
  APP_ORIGIN: apiOrigin,
  EXECUTION_MODE: "inline",
  INTEGRATION_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
  N8N_BASE_URL: baseUrl,
};

let passed = 0;
function assert(condition, label, extra = "") {
  if (!condition) throw new Error(`FAIL: ${label}${extra ? ` (${extra})` : ""}`);
  passed += 1;
  console.log(`ok ${passed} - ${label}`);
}

let sequence = 0;
async function request(path, { method = "GET", body, cookie, csrf } = {}) {
  const headers = { origin: apiOrigin, "cf-connecting-ip": `live-execute-${++sequence}` };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (cookie) headers.cookie = cookie;
  if (csrf) headers["x-csrf-token"] = csrf;
  const response = await worker.fetch(
    new Request(`${apiOrigin}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    env,
  );
  const type = response.headers.get("content-type") || "";
  const payload = type.includes("application/json") ? await response.json() : await response.text();
  return { response, payload };
}

async function n8n(path, method = "GET") {
  const response = await fetch(`${baseUrl}/api/v1${path}`, {
    method,
    headers: { "X-N8N-API-KEY": apiKey, accept: "application/json" },
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text.slice(0, 300) };
  }
  return { status: response.status, ok: response.ok, data };
}

const password = "Live-Execute-Passphrase-2026!";
const userId = crypto.randomUUID();
const businessId = crypto.randomUUID();
const token = randomToken(32);
const csrf = randomToken(32);
const now = new Date().toISOString();
await store.createAccount({
  userId,
  email: "owner@live-execute.test",
  displayName: "Live Execute Owner",
  passwordHash: await hashPassword(password),
  businessId,
  businessName: "Live Execute Lab",
  businessSlug: `live-execute-${businessId.slice(0, 8)}`,
  industry: "Technology",
  membershipId: crypto.randomUUID(),
  now,
  tokenHash: await sha256(token),
  csrfToken: csrf,
  expiresAt: new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString(),
  agentIds: Array.from({ length: 7 }, () => crypto.randomUUID()),
});
const auth = { cookie: `__Host-avenoris_session=${token}`, csrf };

let workflowId = null;
let executionId = null;
let hookWorkflowId = null;
let hookExecutionId = null;
const stamp = new Date().toISOString().slice(0, 19);
const name = `Avenoris live execute probe ${stamp}`;
const hookName = `Avenoris live webhook probe ${stamp}`;

try {
  const connected = await request("/api/business/n8n/connection", {
    method: "POST",
    cookie: auth.cookie,
    csrf: auth.csrf,
    body: { baseUrl, apiKey },
  });
  assert(connected.response.status === 201, "the real connection is stored", `HTTP ${connected.response.status}`);
  assert(connected.payload.connection?.status === "connected", "n8n accepted the per-tenant key");
  assert(!JSON.stringify(connected.payload).includes(apiKey), "the key is never returned");

  const created = await request("/api/business/n8n/api/workflows", {
    method: "POST",
    cookie: auth.cookie,
    csrf: auth.csrf,
    body: {
      name,
      nodes: [
        {
          name: "Start",
          type: "n8n-nodes-base.manualTrigger",
          typeVersion: 1,
          position: [0, 0],
          parameters: {},
        },
        {
          name: "Mark run",
          type: "n8n-nodes-base.set",
          typeVersion: 3.4,
          position: [220, 0],
          parameters: {
            assignments: {
              assignments: [
                {
                  id: "probe-1",
                  name: "probe",
                  value: "avenoris-live-execute",
                  type: "string",
                },
              ],
            },
            options: {},
          },
        },
      ],
      connections: { Start: { main: [[{ node: "Mark run", type: "main", index: 0 }]] } },
      settings: {},
      idempotencyKey: crypto.randomUUID(),
    },
  });
  assert(created.response.status === 202, "the temporary workflow waits for approval");
  const createdDecision = await request(
    `/api/business/tasks/${created.payload.operation.approvalTaskId}/decision`,
    { method: "POST", cookie: auth.cookie, csrf: auth.csrf, body: { decision: "approve" } },
  );
  workflowId = createdDecision.payload.n8nOperation?.result?.workflow?.id || null;
  assert(
    createdDecision.payload.n8nOperation?.status === "completed" && Boolean(workflowId),
    "the real n8n workflow is created after approval",
    createdDecision.payload.n8nOperation?.error || "no id",
  );
  console.log(`   workflow id: ${workflowId}`);

  const runRequest = await request(`/api/business/n8n/api/workflows/${encodeURIComponent(workflowId)}/execute`, {
    method: "POST",
    cookie: auth.cookie,
    csrf: auth.csrf,
    body: {},
  });
  assert(runRequest.response.status === 202, "the run waits for approval, not executed early");
  assert(
    runRequest.payload.operation?.input?.destinationNode === "Mark run",
    "the approval names the real end node",
    JSON.stringify(runRequest.payload.operation?.input || {}),
  );

  const runDecision = await request(
    `/api/business/tasks/${runRequest.payload.operation.approvalTaskId}/decision`,
    { method: "POST", cookie: auth.cookie, csrf: auth.csrf, body: { decision: "approve" } },
  );
  const operation = runDecision.payload.n8nOperation;
  assert(
    operation?.status === "completed",
    "the approved run is executed by n8n",
    `${operation?.status || "no operation"}: ${operation?.error || ""}`,
  );
  executionId = operation?.result?.executionId || null;
  assert(Boolean(executionId), "n8n returned a real execution id");
  console.log(`   execution id: ${executionId}`);

  /* The product reads once. This test waits so it can also prove the final
     status, and it reads the same public execution endpoint the product uses. */
  let execution = operation.result.execution;
  for (let attempt = 0; attempt < 20 && execution?.status !== "success" && execution?.status !== "error"; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 400));
    const read = await request(`/api/business/n8n/api/executions/${encodeURIComponent(executionId)}`, {
      cookie: auth.cookie,
    });
    assert(read.response.status === 200, `the real execution is readable (try ${attempt + 1})`);
    execution = read.payload.execution;
  }
  assert(execution?.status === "success", "the real execution finished successfully", execution?.status || "unknown");
  const executionWorkflowId =
    execution?.workflowId ?? execution?.workflow?.id ?? execution?.workflowData?.id ?? null;
  if (executionWorkflowId === null) {
    console.log("   note: the execution detail does not echo a workflow id; the id came from the run response");
  } else {
    assert(
      String(executionWorkflowId) === String(workflowId),
      "the execution belongs to the temporary workflow",
      JSON.stringify(execution).slice(0, 500),
    );
  }
  assert(!execution?.error, "a successful execution reports no error");

  const detail = await request(`/api/business/n8n/center/executions/${encodeURIComponent(executionId)}`, {
    cookie: auth.cookie,
  });
  assert(detail.response.status === 200, "the center reads the execution detail");
  assert(detail.payload.execution?.lastNodeExecuted === "Mark run", "the last real node is reported");
  assert(detail.payload.execution?.error === null, "the detail reports no error for the success");

  const operationLog = await request("/api/business/n8n/operations", { cookie: auth.cookie });
  const logged = (operationLog.payload.operations || []).find((row) => row.kind === "execute" && row.remoteId === workflowId);
  assert(Boolean(logged), "the run is stored in the operation log");
  assert(
    logged?.result?.execution?.status === "success",
    "the operation log carries the real execution status",
  );

  const deletedExecution = executionId ? await n8n(`/executions/${encodeURIComponent(executionId)}`, "DELETE") : null;
  if (deletedExecution?.ok) {
    console.log("   execution deleted from n8n");
    executionId = null;
  } else {
    console.log(`   execution delete skipped (HTTP ${deletedExecution?.status ?? 0})`);
  }

  const deleteRequest = await request(`/api/business/n8n/api/workflows/${encodeURIComponent(workflowId)}`, {
    method: "DELETE",
    cookie: auth.cookie,
    csrf: auth.csrf,
    body: { confirmName: name },
  });
  assert(deleteRequest.response.status === 202, "the temporary workflow deletion waits for approval");
  const deleteDecision = await request(
    `/api/business/tasks/${deleteRequest.payload.operation.approvalTaskId}/decision`,
    { method: "POST", cookie: auth.cookie, csrf: auth.csrf, body: { decision: "approve" } },
  );
  assert(deleteDecision.payload.n8nOperation?.status === "completed", "the temporary workflow is deleted");
  const gone = await n8n(`/workflows/${encodeURIComponent(workflowId)}`);
  assert(gone.status === 404, "n8n confirms the temporary workflow is gone", `HTTP ${gone.status}`);
  workflowId = null;

  /* Webhook-triggered workflow: the same run API, with real trigger data. */
  const hookCreate = await request("/api/business/n8n/api/workflows", {
    method: "POST",
    cookie: auth.cookie,
    csrf: auth.csrf,
    body: {
      name: hookName,
      nodes: [
        {
          name: "Hook",
          type: "n8n-nodes-base.webhook",
          typeVersion: 2,
          position: [0, 0],
          parameters: {
            httpMethod: "POST",
            path: `avenoris-live-hook-${Date.now()}`,
            responseMode: "onReceived",
            options: {},
          },
        },
        {
          name: "Seen",
          type: "n8n-nodes-base.set",
          typeVersion: 3.4,
          position: [220, 0],
          parameters: {
            assignments: {
              assignments: [
                { id: "seen-1", name: "seen", value: "={{ $json.body.probe }}", type: "string" },
              ],
            },
            options: {},
          },
        },
      ],
      connections: { Hook: { main: [[{ node: "Seen", type: "main", index: 0 }]] } },
      settings: {},
      idempotencyKey: crypto.randomUUID(),
    },
  });
  assert(hookCreate.response.status === 202, "the temporary webhook workflow waits for approval");
  const hookCreated = await request(
    `/api/business/tasks/${hookCreate.payload.operation.approvalTaskId}/decision`,
    { method: "POST", cookie: auth.cookie, csrf: auth.csrf, body: { decision: "approve" } },
  );
  hookWorkflowId = hookCreated.payload.n8nOperation?.result?.workflow?.id || null;
  assert(Boolean(hookWorkflowId), "the temporary webhook workflow is created", hookCreated.payload.n8nOperation?.error || "no id");

  /* Real publication. The API key may lack workflow:activate/deactivate; that
     is reported, not hidden. A completed activation is checked against n8n. */
  let activationVerified = false;
  const hookActivate = await request(
    `/api/business/n8n/api/workflows/${encodeURIComponent(hookWorkflowId)}/activate`,
    { method: "POST", cookie: auth.cookie, csrf: auth.csrf, body: {} },
  );
  if (hookActivate.response.status === 202) {
    const activateDecision = await request(
      `/api/business/tasks/${hookActivate.payload.operation.approvalTaskId}/decision`,
      { method: "POST", cookie: auth.cookie, csrf: auth.csrf, body: { decision: "approve" } },
    );
    const activateOperation = activateDecision.payload.n8nOperation;
    if (activateOperation?.status === "completed") {
      const activeRead = await n8n(`/workflows/${encodeURIComponent(hookWorkflowId)}`);
      assert(activeRead.data?.active === true, "n8n reports the temporary webhook workflow active");
      const hookDeactivate = await request(
        `/api/business/n8n/api/workflows/${encodeURIComponent(hookWorkflowId)}/deactivate`,
        { method: "POST", cookie: auth.cookie, csrf: auth.csrf, body: {} },
      );
      if (hookDeactivate.response.status === 202) {
        const deactivateDecision = await request(
          `/api/business/tasks/${hookDeactivate.payload.operation.approvalTaskId}/decision`,
          { method: "POST", cookie: auth.cookie, csrf: auth.csrf, body: { decision: "approve" } },
        );
        const deactivateOperation = deactivateDecision.payload.n8nOperation;
        if (deactivateOperation?.status === "completed") {
          const inactiveRead = await n8n(`/workflows/${encodeURIComponent(hookWorkflowId)}`);
          assert(inactiveRead.data?.active === false, "n8n reports the temporary webhook workflow inactive");
          activationVerified = true;
        } else {
          console.log(`   note: deactivation not completed: ${deactivateOperation?.error || "no operation"}`);
        }
      } else {
        console.log(`   note: deactivation request rejected: HTTP ${hookDeactivate.response.status}`);
      }
    } else {
      console.log(`   note: activation not completed: ${activateOperation?.error || "no operation"}`);
    }
  } else {
    console.log(`   note: activation request rejected: HTTP ${hookActivate.response.status}`);
  }
  if (!activationVerified) {
    console.log("   note: activation/deactivation could not be verified with this API key");
  }

  const hookRunRequest = await request(
    `/api/business/n8n/api/workflows/${encodeURIComponent(hookWorkflowId)}/execute`,
    { method: "POST", cookie: auth.cookie, csrf: auth.csrf, body: { payload: { probe: "avenoris-live" } } },
  );
  assert(hookRunRequest.response.status === 202, "the webhook run waits for approval");
  assert(
    hookRunRequest.payload.operation?.input?.triggerStart === "webhook",
    "the approval names the webhook start",
  );
  const hookRunDecision = await request(
    `/api/business/tasks/${hookRunRequest.payload.operation.approvalTaskId}/decision`,
    { method: "POST", cookie: auth.cookie, csrf: auth.csrf, body: { decision: "approve" } },
  );
  const hookOperation = hookRunDecision.payload.n8nOperation;
  assert(hookOperation?.status === "completed", "the webhook workflow really runs", hookOperation?.error || "no status");
  hookExecutionId = hookOperation?.result?.executionId || null;
  assert(Boolean(hookExecutionId), "the webhook run returns a real execution id");
  assert(hookOperation?.result?.triggerDataProvided === true, "the result states that trigger data was supplied");

  let hookExecution = hookOperation.result.execution;
  for (let attempt = 0; attempt < 20 && hookExecution?.status !== "success" && hookExecution?.status !== "error"; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 400));
    const read = await request(`/api/business/n8n/api/executions/${encodeURIComponent(hookExecutionId)}`, {
      cookie: auth.cookie,
    });
    hookExecution = read.payload.execution;
  }
  assert(hookExecution?.status === "success", "the webhook execution finished successfully", hookExecution?.status || "unknown");
  const hookRaw = await n8n(`/executions/${encodeURIComponent(hookExecutionId)}?includeData=true`);
  const seen = hookRaw.data?.data?.resultData?.runData?.Seen?.[0]?.data?.main?.[0]?.[0]?.json?.seen;
  assert(seen === "avenoris-live", "the webhook payload reached the downstream node", String(seen));

  const hookGone = await n8n(`/workflows/${encodeURIComponent(hookWorkflowId)}`, "DELETE");
  assert(hookGone.ok, "the temporary webhook workflow is removed", `HTTP ${hookGone.status}`);
  hookWorkflowId = null;

  console.log(
    `\nLive n8n execute checks passed: ${passed} assertions. Activation/deactivation: ${
      activationVerified ? "verified" : "NOT VERIFIED"
    }. Temporary workflows removed.`,
  );
} finally {
  if (workflowId) {
    const removed = await n8n(`/workflows/${encodeURIComponent(workflowId)}`, "DELETE").catch(() => null);
    console.log(`cleanup: workflow ${workflowId} delete HTTP ${removed?.status ?? 0}`);
  }
  if (executionId) {
    const removed = await n8n(`/executions/${encodeURIComponent(executionId)}`, "DELETE").catch(() => null);
    console.log(`cleanup: execution ${executionId} delete HTTP ${removed?.status ?? 0}`);
  }
  if (hookWorkflowId) {
    /* If the test stopped before its own deactivation, stop the temporary
       workflow through the stored connection before deleting it. This is
       cleanup of a test object; it never touches a real workflow. */
    await request(`/api/business/n8n/center/workflows/${encodeURIComponent(hookWorkflowId)}/active`, {
      method: "POST",
      cookie: auth.cookie,
      csrf: auth.csrf,
      body: { active: false },
    }).catch(() => null);
    const removed = await n8n(`/workflows/${encodeURIComponent(hookWorkflowId)}`, "DELETE").catch(() => null);
    console.log(`cleanup: webhook workflow ${hookWorkflowId} delete HTTP ${removed?.status ?? 0}`);
  }
  if (hookExecutionId) {
    const removed = await n8n(`/executions/${encodeURIComponent(hookExecutionId)}`, "DELETE").catch(() => null);
    console.log(`cleanup: webhook execution ${hookExecutionId} delete HTTP ${removed?.status ?? 0}`);
  }
  /* An id can be missing when a create response fails before it is stored.
     Sweep only the two test-name prefixes, never a real workflow. */
  const listed = await n8n("/workflows?limit=100").catch(() => null);
  for (const workflow of listed?.data?.data || []) {
    if (!/^Avenoris live (execute|webhook) probe /.test(String(workflow.name))) continue;
    await request(`/api/business/n8n/center/workflows/${encodeURIComponent(workflow.id)}/active`, {
      method: "POST",
      cookie: auth.cookie,
      csrf: auth.csrf,
      body: { active: false },
    }).catch(() => null);
    const removed = await n8n(`/workflows/${encodeURIComponent(workflow.id)}`, "DELETE").catch(() => null);
    console.log(`cleanup: swept workflow ${workflow.id} delete HTTP ${removed?.status ?? 0}`);
  }
}
