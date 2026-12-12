/*
 * n8n public-API checks. No request leaves the process.
 *
 * The real connection, encryption, routing, approval and dispatch paths run
 * against a mocked https://n8n.test API. Reads are immediate. Every write,
 * activation, execution, retry, stop and deletion must be approved first; this
 * suite asserts that no n8n mutation happens before the owner decision and that
 * a rejection never reaches n8n.
 */
import { readFileSync } from "node:fs";
import worker from "./worker.js";
import { LocalD1 } from "./tenant/local-d1.mjs";
import { TenantStore } from "./tenant/store.js";
import { PlatformStore } from "./tenant/platform-store.js";
import {
  hashPassword,
  randomToken,
  SESSION_TTL_SECONDS,
  sha256,
} from "./tenant/auth.js";
import { signN8nPayload } from "./tenant/n8n.js";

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
const platformStore = new PlatformStore(d1);

const appOrigin = "https://n8n-api.test";
const password = "N8n-Api-Passphrase-2026!";
const apiKey = "n8n-test-api-key-do-not-log";
const env = {
  DB: d1,
  APP_ORIGIN: appOrigin,
  EXECUTION_MODE: "inline",
  INTEGRATION_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString("base64"),
};

const n8n = {
  calls: [],
  down: false,
  offline: false,
  redirectTo: null,
  runFails: false,
  runNeedsEvent: false,
  runUnsupported: false,
  executionReadFails: false,
  runAborts: false,
  runResultStatus: null,
  runSequence: 0,
  workflows: {
    "wf-1": {
      id: "wf-1",
      name: "Welcome flow",
      active: true,
      nodes: [
        { name: "Start", type: "n8n-nodes-base.manualTrigger", typeVersion: 1, position: [0, 0], parameters: {} },
        { name: "Compose", type: "n8n-nodes-base.set", typeVersion: 3.4, position: [200, 0], parameters: {} },
      ],
      connections: { Start: { main: [[{ node: "Compose", type: "main", index: 0 }]] } },
      settings: {},
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-02-01T00:00:00.000Z",
    },
    "wf-2": {
      id: "wf-2",
      name: "Invoice follow-up",
      active: false,
      nodes: [{ name: "Start", type: "n8n-nodes-base.manualTrigger", typeVersion: 1, position: [0, 0], parameters: {} }],
      connections: {},
      settings: {},
      createdAt: "2026-01-02T00:00:00.000Z",
      updatedAt: "2026-02-02T00:00:00.000Z",
    },
  },
  executions: [
    {
      id: "exec-9",
      workflowId: "wf-1",
      status: "success",
      mode: "manual",
      startedAt: "2026-03-01T10:00:00.000Z",
      stoppedAt: "2026-03-01T10:00:02.000Z",
      finished: true,
    },
  ],
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

globalThis.fetch = async (input, init = {}) => {
  const url = String(input);
  if (!url.startsWith("https://n8n.test/api/v1/")) {
    throw new Error(`Unexpected network call in n8n API check: ${url}`);
  }
  const parsed = new URL(url);
  const method = (init.method || "GET").toUpperCase();
  const path = parsed.pathname.replace("/api/v1", "");
  const headers = Object.fromEntries(
    Object.entries(init.headers || {}).map(([name, value]) => [String(name).toLowerCase(), value]),
  );
  n8n.calls.push({ url, method, path, headers, query: parsed.searchParams, body: init.body });
  if (n8n.redirectTo) {
    const location = n8n.redirectTo;
    n8n.redirectTo = null;
    return new Response(null, { status: 307, headers: { location } });
  }
  if (n8n.offline) {
    const error = new TypeError("fetch failed");
    error.cause = { code: "ECONNREFUSED" };
    throw error;
  }
  if (n8n.down) {
    return jsonResponse({ message: "mock n8n unavailable" }, 503);
  }
  if (path === "/workflows" && method === "GET") {
    const limit = parsed.searchParams.get("limit") === "1" ? 1 : 100;
    const rows = Object.values(n8n.workflows).slice(0, limit);
    return jsonResponse({ data: rows, count: Object.keys(n8n.workflows).length, nextCursor: null });
  }
  if (path === "/workflows" && method === "POST") {
    const body = JSON.parse(init.body || "{}");
    const created = {
      id: "wf-new",
      name: body.name,
      active: false,
      nodes: body.nodes || [],
      connections: body.connections || {},
      settings: body.settings || {},
      createdAt: "2026-03-02T00:00:00.000Z",
      updatedAt: "2026-03-02T00:00:00.000Z",
    };
    n8n.workflows["wf-new"] = created;
    return jsonResponse(created, 201);
  }
  const workflowMatch = /^\/workflows\/([^/]+)$/.exec(path);
  if (workflowMatch && method === "GET") {
    const workflow = n8n.workflows[workflowMatch[1]];
    return workflow ? jsonResponse(workflow) : jsonResponse({ message: "not found" }, 404);
  }
  if (workflowMatch && method === "PUT") {
    const current = n8n.workflows[workflowMatch[1]];
    if (!current) return jsonResponse({ message: "not found" }, 404);
    const body = JSON.parse(init.body || "{}");
    const updated = { ...current, ...body, updatedAt: "2026-03-03T00:00:00.000Z" };
    n8n.workflows[workflowMatch[1]] = updated;
    return jsonResponse(updated);
  }
  if (workflowMatch && method === "DELETE") {
    delete n8n.workflows[workflowMatch[1]];
    return new Response(null, { status: 204 });
  }
  const actionMatch = /^\/workflows\/([^/]+)\/(run|activate|deactivate|publish|unpublish)$/.exec(path);
  if (actionMatch && method === "POST") {
    const [ , id, action ] = actionMatch;
    if (action === "publish" || action === "unpublish") {
      return jsonResponse({ message: "Unknown API endpoint" }, 404);
    }
    if (action === "run") {
      let body = {};
      try {
        body = JSON.parse(init.body || "{}");
      } catch {
        body = {};
      }
      if (!body.runData || typeof body.runData !== "object") {
        return jsonResponse({ message: "request/body/runData Must be an object" }, 400);
      }
      if (!body.destinationNode?.nodeName || !["inclusive", "exclusive"].includes(body.destinationNode?.mode)) {
        return jsonResponse({ message: "request/body must have required property 'destinationNode'" }, 400);
      }
      const workflow = n8n.workflows[id];
      if (!workflow) return jsonResponse({ message: "not found" }, 404);
      if (n8n.runUnsupported) return jsonResponse({ message: "POST method not allowed" }, 405);
      if (n8n.runNeedsEvent) return jsonResponse({ message: "Trigger event required" }, 409);
      if (!(workflow.nodes || []).some((node) => node.name === body.destinationNode.nodeName)) {
        return jsonResponse({ message: "destinationNode.nodeName is not a node in the workflow" }, 400);
      }
      if (n8n.runAborts) {
        const error = new Error("aborted");
        error.name = "AbortError";
        throw error;
      }
      if (n8n.runFails) return jsonResponse({ message: "mock run failed" }, 500);
      n8n.runSequence += 1;
      const executionId = `exec-run-${n8n.runSequence}`;
      n8n.executions.push({
        id: executionId,
        workflowId: id,
        status: n8n.runResultStatus || "success",
        mode: "manual",
        startedAt: "2026-03-05T10:00:00.000Z",
        stoppedAt: "2026-03-05T10:00:01.000Z",
        finished: true,
      });
      return jsonResponse({ executionId });
    }
    if (!n8n.workflows[id]) return jsonResponse({ message: "not found" }, 404);
    n8n.workflows[id] = { ...n8n.workflows[id], active: action === "activate" };
    return jsonResponse(n8n.workflows[id]);
  }
  if (path === "/executions" && method === "GET") {
    return jsonResponse({ data: n8n.executions, count: n8n.executions.length, nextCursor: null });
  }
  const executionMatch = /^\/executions\/([^/]+)\/(retry|stop)$/.exec(path);
  if (executionMatch && method === "POST") {
    return jsonResponse({ id: executionMatch[1], retried: executionMatch[2] === "retry" });
  }
  const executionDetailMatch = /^\/executions\/([^/]+)$/.exec(path);
  if (executionDetailMatch && method === "GET") {
    if (n8n.executionReadFails) return jsonResponse({ message: "exchange failed" }, 500);
    const row = n8n.executions.find((entry) => String(entry.id) === executionDetailMatch[1]);
    if (!row) return jsonResponse({ message: "execution not found" }, 404);
    return jsonResponse({
      ...row,
      data: {
        resultData: {
          lastNodeExecuted: row.status === "error" ? "Send email" : "Respond to Webhook",
          error:
            row.status === "error"
              ? { message: "SMTP connection refused", node: { name: "Send email" } }
              : undefined,
          runData: {},
        },
      },
    });
  }
  return jsonResponse({ message: `unmocked n8n path: ${method} ${path}` }, 404);
};

let passed = 0;
function assert(condition, label) {
  if (!condition) throw new Error(`FAIL: ${label}`);
  passed += 1;
  console.log(`ok ${passed} - ${label}`);
}

let sequence = 0;
async function request(
  path,
  { method = "GET", body, cookie, csrf, origin = appOrigin } = {},
) {
  const headers = {
    origin,
    "cf-connecting-ip": `n8n-api-test-${++sequence}`,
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
  const payload = type.includes("application/json") ? await response.json() : await response.text();
  return { response, payload };
}

function cookieFor(setCookie) {
  return setCookie?.split(";")[0] ?? "";
}

async function seedTenant({ email, name, businessName, industry }) {
  const userId = crypto.randomUUID();
  const businessId = crypto.randomUUID();
  const token = randomToken(32);
  const csrf = randomToken(32);
  const slug = `${businessName.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 32)}-${businessId.slice(0, 8)}`;
  const now = new Date().toISOString();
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
    tokenHash: await sha256(token),
    csrfToken: csrf,
    expiresAt: new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString(),
    agentIds: Array.from({ length: 7 }, () => crypto.randomUUID()),
  });
  return {
    user: { id: userId, email },
    business: { id: businessId, name: businessName, industry, slug },
    cookie: `__Host-avenoris_session=${token}`,
    csrf,
  };
}

const a = await seedTenant({
  email: "owner@n8n-a.test",
  name: "n8n Owner A",
  businessName: "Northline Studio",
  industry: "Professional Services",
});
const b = await seedTenant({
  email: "owner@n8n-b.test",
  name: "n8n Owner B",
  businessName: "Southline Clinic",
  industry: "Healthcare",
});

const unauth = await request("/api/business/n8n/api/status");
assert(unauth.response.status === 401, "n8n API status requires a session");

const statusBefore = await request("/api/business/n8n/api/status", { cookie: a.cookie });
assert(statusBefore.response.status === 200, "status is readable before a connection");
assert(statusBefore.payload.configured === false, "status reports the missing connection");

const listBefore = await request("/api/business/n8n/api/workflows", { cookie: a.cookie });
assert(listBefore.response.status === 409, "remote workflows require a connection");
assert(listBefore.payload.error?.code === "N8N_NOT_CONNECTED", "the missing connection is explicit");

const insecure = await request("/api/business/n8n/connection", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { baseUrl: "http://n8n.test", apiKey },
});
assert(insecure.response.status === 400, "a plain HTTP n8n URL is rejected");

const connected = await request("/api/business/n8n/connection", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { baseUrl: "https://n8n.test", apiKey },
});
assert(connected.response.status === 201, "an owner stores an encrypted n8n connection");
assert(connected.payload.connection?.status === "connected", "the connection passed the mocked health check");
assert(!JSON.stringify(connected.payload).includes(apiKey), "the API key is never returned");
assert(Boolean(connected.payload.webhookSecret), "the webhook signing secret is issued once");
const connectionRead = await request("/api/business/n8n", { cookie: a.cookie });
assert(connectionRead.response.status === 200, "the owner reads the connection view");
assert(!JSON.stringify(connectionRead.payload).includes(apiKey), "the connection view never includes the key");
assert(!JSON.stringify(connectionRead.payload).includes("webhookSecret"), "the stored webhook secret is not returned again");

const status = await request("/api/business/n8n/api/status", { cookie: a.cookie });
assert(status.payload.configured === true && status.payload.reachable === true, "the n8n API reports a live mocked connection");
assert(status.payload.workflowCount === 2, "the status uses n8n's own workflow count");
assert(!JSON.stringify(status.payload).includes(apiKey), "the status never leaks the key");

const workflows = await request("/api/business/n8n/api/workflows", { cookie: a.cookie });
assert(workflows.response.status === 200, "remote workflows are listed");
assert(workflows.payload.workflows.length === 2, "the remote workflow list is returned");
assert(
  workflows.payload.workflows.every((workflow) => workflow.id && workflow.name),
  "remote workflow rows carry real ids and names",
);
const pagedWorkflows = await request(
  "/api/business/n8n/api/workflows?cursor=workflow-page-2",
  { cookie: a.cookie },
);
assert(pagedWorkflows.response.status === 200, "a workflow page cursor is accepted");
assert(
  n8n.calls.some(
    (call) => call.path === "/workflows" && call.query.get("cursor") === "workflow-page-2",
  ),
  "the workflow cursor reaches n8n",
);
const remoteDetail = await request("/api/business/n8n/api/workflows/wf-1", { cookie: a.cookie });
assert(remoteDetail.response.status === 200, "a remote workflow definition is readable");
assert(remoteDetail.payload.workflow?.nodes?.length === 2, "the workflow definition includes its nodes");

const executions = await request("/api/business/n8n/api/executions", { cookie: a.cookie });
assert(executions.response.status === 200, "remote execution history is readable");
assert(executions.payload.executions[0]?.id === "exec-9", "execution rows are returned from n8n");
const pagedExecutions = await request(
  "/api/business/n8n/api/executions?cursor=execution-page-2",
  { cookie: a.cookie },
);
assert(pagedExecutions.response.status === 200, "an execution page cursor is accepted");
assert(
  n8n.calls.some(
    (call) => call.path === "/executions" && call.query.get("cursor") === "execution-page-2",
  ),
  "the execution cursor reaches n8n",
);

/* ---------------------------------------------------------- create approval */

const writesBefore = n8n.calls.filter((call) => call.method !== "GET").length;
const createRequest = await request("/api/business/n8n/api/workflows", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {
    name: "Avenoris created flow",
    nodes: [{ name: "Start", type: "n8n-nodes-base.manualTrigger", typeVersion: 1, position: [0, 0], parameters: {} }],
    connections: {},
    settings: {},
    idempotencyKey: "n8n-create-1",
  },
});
assert(createRequest.response.status === 202, "workflow creation is accepted as an approval request");
assert(createRequest.payload.status === "pending_approval", "creation waits for approval");
const createTaskId = createRequest.payload.operation?.approvalTaskId;
assert(Boolean(createTaskId), "the request stores an approval task");
assert(
  n8n.calls.filter((call) => call.method !== "GET").length === writesBefore,
  "no n8n write happens before the decision",
);

const duplicateCreate = await request("/api/business/n8n/api/workflows", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {
    name: "Avenoris created flow",
    nodes: [{ name: "Start", type: "n8n-nodes-base.manualTrigger", typeVersion: 1, position: [0, 0], parameters: {} }],
    connections: {},
    settings: {},
    idempotencyKey: "n8n-create-1",
  },
});
assert(duplicateCreate.response.status === 202, "a repeated idempotency key is accepted");
assert(duplicateCreate.payload.reused === true, "the repeated request reuses the stored operation");
assert(duplicateCreate.payload.operation?.approvalTaskId === createTaskId, "the duplicate creates no second task");

const approvedCreate = await request(`/api/business/tasks/${createTaskId}/decision`, {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { decision: "approve" },
});
assert(approvedCreate.response.status === 200, "the owner approves the workflow creation");
assert(approvedCreate.payload.n8nOperation?.status === "completed", "the approved creation reaches n8n");
assert(approvedCreate.payload.n8nOperation?.result?.workflow?.id === "wf-new", "the real n8n workflow id is stored");
assert(
  n8n.calls.some((call) => call.method === "POST" && call.path === "/workflows" && call.headers["idempotency-key"]),
  "the mutation carries an idempotency key",
);

/* -------------------------------------------------------- rejected execute */

const runWritesBefore = n8n.calls.filter((call) => call.path.endsWith("/run")).length;
const executeRequest = await request("/api/business/n8n/api/workflows/wf-1/execute", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {},
});
assert(executeRequest.response.status === 202, "a workflow execution waits for approval");
const executeTaskId = executeRequest.payload.operation?.approvalTaskId;
const rejectedExecute = await request(`/api/business/tasks/${executeTaskId}/decision`, {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { decision: "reject" },
});
assert(rejectedExecute.response.status === 200, "the owner rejects the execution");
assert(rejectedExecute.payload.n8nOperation?.status === "denied", "the rejection is stored");
assert(
  n8n.calls.filter((call) => call.path.endsWith("/run")).length === runWritesBefore,
  "a rejected execution never reaches n8n",
);

/* ------------------------------------------------------- approved run */

const runRequest = await request("/api/business/n8n/api/workflows/wf-1/execute", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {},
});
assert(runRequest.response.status === 202, "a run request is parked for approval");
assert(
  runRequest.payload.operation?.input?.destinationNode === "Compose",
  "the approval names the real end node before any run starts",
);
const approvedRun = await request(`/api/business/tasks/${runRequest.payload.operation.approvalTaskId}/decision`, {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { decision: "approve" },
});
assert(approvedRun.payload.n8nOperation?.status === "completed", "the approved run reaches n8n");
assert(
  approvedRun.payload.n8nOperation?.result?.executionId === "exec-run-1",
  "n8n returned the real execution id",
);
assert(
  approvedRun.payload.n8nOperation?.result?.execution?.status === "success",
  "the run result carries the real execution status",
);
assert(
  approvedRun.payload.n8nOperation?.result?.destinationNode === "Compose",
  "the run result names the destination node",
);
const runCall = [...n8n.calls]
  .reverse()
  .find((call) => call.method === "POST" && call.path === "/workflows/wf-1/run");
const runBody = JSON.parse(runCall?.body || "{}");
assert(
  runBody.destinationNode?.nodeName === "Compose" && runBody.destinationNode?.mode === "inclusive",
  "the run sends the documented destinationNode shape",
);
assert(
  runBody.runData && Object.keys(runBody.runData).length === 0,
  "an empty runData object starts from the saved trigger",
);
assert(Boolean(runCall?.headers["idempotency-key"]), "the run carries an idempotency key");

/* A run that n8n starts but that ends in error is a failed operation, not a
   completed one. The execution id and real error stay in the result. */
n8n.runResultStatus = "error";
const endedRequest = await request("/api/business/n8n/api/workflows/wf-1/execute", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {},
});
const endedRun = await request(
  `/api/business/tasks/${endedRequest.payload.operation.approvalTaskId}/decision`,
  { method: "POST", cookie: a.cookie, csrf: a.csrf, body: { decision: "approve" } },
);
n8n.runResultStatus = null;
assert(endedRun.payload.task?.status === "failed", "an execution that ends in error fails the task");
assert(endedRun.payload.n8nOperation?.status === "failed", "the operation is not marked completed");
assert(Boolean(endedRun.payload.n8nOperation?.result?.executionId), "the failed run keeps its execution id");
assert(
  /ended with status "error"/.test(endedRun.payload.n8nOperation?.error || ""),
  "the error names the real execution status",
);
assert(
  /SMTP connection refused/.test(endedRun.payload.n8nOperation?.error || ""),
  "the error carries n8n's real failure text",
);

/* An explicit destination must match a real node. */
const explicitRequest = await request("/api/business/n8n/api/workflows/wf-1/execute", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { destinationNode: "Start" },
});
assert(explicitRequest.response.status === 202, "an explicit destination is accepted");
assert(
  explicitRequest.payload.operation?.input?.destinationNode === "Start",
  "the explicit destination is stored on the approval",
);
const explicitRun = await request(
  `/api/business/tasks/${explicitRequest.payload.operation.approvalTaskId}/decision`,
  { method: "POST", cookie: a.cookie, csrf: a.csrf, body: { decision: "approve" } },
);
assert(
  explicitRun.payload.n8nOperation?.result?.destinationNode === "Start",
  "the explicit destination reaches the run result",
);

const unknownDestination = await request("/api/business/n8n/api/workflows/wf-1/execute", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { destinationNode: "Not a real node" },
});
assert(unknownDestination.response.status === 400, "an unknown destination is refused");
assert(
  unknownDestination.payload.error?.code === "N8N_DESTINATION_UNKNOWN" &&
    unknownDestination.payload.error?.detail?.nodes?.includes("Start"),
  "the refusal lists real node names",
);
assert(!unknownDestination.payload.operation, "an unknown destination creates no approval task");

const badPayload = await request("/api/business/n8n/api/workflows/wf-1/execute", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { payload: [] },
});
assert(badPayload.response.status === 400, "a non-object payload is refused");
assert(badPayload.payload.error?.code === "N8N_PAYLOAD_INVALID", "the payload error is explicit");

/* A webhook trigger runs through the same API with real trigger data. */
n8n.workflows["wf-hook"] = {
  id: "wf-hook",
  name: "Webhook intake",
  active: true,
  nodes: [
    {
      name: "Hook",
      type: "n8n-nodes-base.webhook",
      typeVersion: 2,
      position: [0, 0],
      parameters: { httpMethod: "POST", path: "avenoris-hook", authentication: "none" },
    },
    { name: "Handle", type: "n8n-nodes-base.set", typeVersion: 3.4, position: [200, 0], parameters: {} },
  ],
  connections: { Hook: { main: [[{ node: "Handle", type: "main", index: 0 }]] } },
  settings: {},
  createdAt: "2026-03-06T00:00:00.000Z",
  updatedAt: "2026-03-06T00:00:00.000Z",
};
const hookRequest = await request("/api/business/n8n/api/workflows/wf-hook/execute", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { payload: { probe: "yes" } },
});
assert(hookRequest.response.status === 202, "a webhook workflow is parked for approval");
assert(
  hookRequest.payload.operation?.input?.destinationNode === "Handle" &&
    hookRequest.payload.operation?.input?.triggerStart === "webhook",
  "the approval names the webhook trigger and end node",
);
const hookRun = await request(
  `/api/business/tasks/${hookRequest.payload.operation.approvalTaskId}/decision`,
  { method: "POST", cookie: a.cookie, csrf: a.csrf, body: { decision: "approve" } },
);
delete n8n.workflows["wf-hook"];
assert(hookRun.payload.n8nOperation?.status === "completed", "the webhook workflow really runs");
assert(
  hookRun.payload.n8nOperation?.result?.triggerDataProvided === true,
  "the result states that trigger data was supplied",
);
const hookCall = [...n8n.calls]
  .reverse()
  .find((call) => call.method === "POST" && call.path === "/workflows/wf-hook/run");
const hookRunBody = JSON.parse(hookCall?.body || "{}");
assert(
  hookRunBody.runData?.Hook?.[0]?.data?.main?.[0]?.[0]?.json?.body?.probe === "yes",
  "the webhook payload reaches the trigger run data",
);

/* A started run is not a failed run when only the status read fails. */
n8n.executionReadFails = true;
const unreadableRequest = await request("/api/business/n8n/api/workflows/wf-1/execute", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {},
});
const unreadableRun = await request(
  `/api/business/tasks/${unreadableRequest.payload.operation.approvalTaskId}/decision`,
  { method: "POST", cookie: a.cookie, csrf: a.csrf, body: { decision: "approve" } },
);
n8n.executionReadFails = false;
assert(
  unreadableRun.payload.n8nOperation?.status === "completed",
  "a started run stays completed when the status read fails",
);
assert(
  Boolean(unreadableRun.payload.n8nOperation?.result?.execution?.readError),
  "the unread status is reported, not hidden or invented",
);

/* A trigger that needs an external event is named, never faked. */
n8n.runNeedsEvent = true;
const eventRequest = await request("/api/business/n8n/api/workflows/wf-1/execute", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {},
});
const eventRun = await request(
  `/api/business/tasks/${eventRequest.payload.operation.approvalTaskId}/decision`,
  { method: "POST", cookie: a.cookie, csrf: a.csrf, body: { decision: "approve" } },
);
n8n.runNeedsEvent = false;
assert(eventRun.payload.task?.status === "failed", "a run that n8n cannot start fails the task");
assert(
  /external event/.test(eventRun.payload.n8nOperation?.error || ""),
  "the failure names the external-event limit and the webhook route",
);

/* A version without the run endpoint gets an honest answer. */
n8n.runUnsupported = true;
const unsupportedRequest = await request("/api/business/n8n/api/workflows/wf-1/execute", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {},
});
const unsupportedRun = await request(
  `/api/business/tasks/${unsupportedRequest.payload.operation.approvalTaskId}/decision`,
  { method: "POST", cookie: a.cookie, csrf: a.csrf, body: { decision: "approve" } },
);
n8n.runUnsupported = false;
assert(unsupportedRun.payload.n8nOperation?.status === "failed", "an unsupported run endpoint is not reported as success");
assert(
  /public run API/.test(unsupportedRun.payload.n8nOperation?.error || ""),
  "the old-version error names the missing run API",
);

/* A timeout is ambiguous: the run may already be executing. */
n8n.runAborts = true;
const timeoutRequest = await request("/api/business/n8n/api/workflows/wf-1/execute", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {},
});
const timeoutRun = await request(
  `/api/business/tasks/${timeoutRequest.payload.operation.approvalTaskId}/decision`,
  { method: "POST", cookie: a.cookie, csrf: a.csrf, body: { decision: "approve" } },
);
n8n.runAborts = false;
assert(timeoutRun.payload.task?.status === "failed", "an unconfirmed run is not reported as success");
assert(
  /may have started/i.test(timeoutRun.payload.n8nOperation?.error || ""),
  "the timeout warns that the run may have started",
);

/* Several ends: choose one, do not guess a branch. */
n8n.workflows["wf-branch"] = {
  id: "wf-branch",
  name: "Branching flow",
  active: false,
  nodes: [
    { name: "Start", type: "n8n-nodes-base.manualTrigger", typeVersion: 1, position: [0, 0], parameters: {} },
    { name: "Path A", type: "n8n-nodes-base.set", typeVersion: 3.4, position: [200, -100], parameters: {} },
    { name: "Path B", type: "n8n-nodes-base.set", typeVersion: 3.4, position: [200, 100], parameters: {} },
  ],
  connections: {
    Start: { main: [[{ node: "Path A", type: "main", index: 0 }], [{ node: "Path B", type: "main", index: 0 }]] },
  },
  settings: {},
  createdAt: "2026-03-04T00:00:00.000Z",
  updatedAt: "2026-03-04T00:00:00.000Z",
};
const branchRequest = await request("/api/business/n8n/api/workflows/wf-branch/execute", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {},
});
delete n8n.workflows["wf-branch"];
assert(branchRequest.response.status === 400, "an ambiguous run is refused before approval");
assert(
  branchRequest.payload.error?.code === "N8N_DESTINATION_REQUIRED",
  "the refusal names the missing destination",
);
assert(
  branchRequest.payload.error?.detail?.candidates?.includes("Path A") &&
    branchRequest.payload.error?.detail?.candidates?.includes("Path B"),
  "the refusal lists the real end nodes",
);
assert(!branchRequest.payload.operation, "an ambiguous run creates no approval task");

/* ------------------------------------------------------- failed execution */

n8n.runFails = true;
const failedRunRequest = await request("/api/business/n8n/api/workflows/wf-1/execute", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {},
});
const failedRun = await request(
  `/api/business/tasks/${failedRunRequest.payload.operation.approvalTaskId}/decision`,
  {
    method: "POST",
    cookie: a.cookie,
    csrf: a.csrf,
    body: { decision: "approve" },
  },
);
assert(
  failedRun.payload.task?.status === "failed",
  `a failed approved run is reported as failed (${failedRun.payload.task?.status}/${failedRun.payload.n8nOperation?.status})`,
);
assert(failedRun.payload.n8nOperation?.status === "failed", "the n8n failure is stored");
assert(
  /mock run failed/.test(failedRun.payload.n8nOperation?.error || ""),
  "the real n8n error message is stored, not only the HTTP status",
);
const failedTaskRow = await d1
  .prepare("SELECT status FROM tasks WHERE business_id = ? AND id = ?")
  .bind(a.business.id, failedRunRequest.payload.operation.approvalTaskId)
  .first();
assert(failedTaskRow?.status === "failed", "the task row matches the failed operation");
n8n.runFails = false;

/* --------------------------------------------------------- activate + delete */

const activateRequest = await request("/api/business/n8n/api/workflows/wf-2/activate", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {},
});
assert(activateRequest.response.status === 202, "activation is accepted as an approval request");
const activated = await request(`/api/business/tasks/${activateRequest.payload.operation.approvalTaskId}/decision`, {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { decision: "approve" },
});
assert(activated.payload.n8nOperation?.status === "completed", "the approved activation completes");
assert(
  n8n.calls.some((call) => call.path === "/workflows/wf-2/activate" && call.method === "POST"),
  "activation falls back to the legacy n8n endpoint",
);

const wrongDelete = await request("/api/business/n8n/api/workflows/wf-2", {
  method: "DELETE",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { confirmName: "Wrong name" },
});
assert(wrongDelete.response.status === 400, "workflow deletion requires an explicit confirmation");
const deleteRequest = await request("/api/business/n8n/api/workflows/wf-2", {
  method: "DELETE",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { confirmName: "Invoice follow-up" },
});
assert(deleteRequest.response.status === 202, "a confirmed deletion waits for approval");
assert(Boolean(n8n.workflows["wf-2"]), "the workflow still exists before the decision");
const deleted = await request(`/api/business/tasks/${deleteRequest.payload.operation.approvalTaskId}/decision`, {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { decision: "approve" },
});
assert(deleted.payload.n8nOperation?.status === "completed", "the approved deletion completes");
assert(!n8n.workflows["wf-2"], "the workflow is removed only after approval");

/* --------------------------------------------------------------- retry */

const retryRequest = await request("/api/business/n8n/api/executions/exec-9/retry", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {},
});
assert(retryRequest.response.status === 202, "an execution retry waits for approval");
const retried = await request(`/api/business/tasks/${retryRequest.payload.operation.approvalTaskId}/decision`, {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { decision: "approve" },
});
assert(retried.payload.n8nOperation?.status === "completed", "the approved retry completes");
assert(
  n8n.calls.some((call) => call.path === "/executions/exec-9/retry" && call.method === "POST"),
  "the retry reached the n8n execution endpoint",
);

/* ------------------------------------------------------- cancelled approval */

const cancelStopRequest = await request("/api/business/n8n/api/executions/exec-9/stop", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { reason: "cancel test" },
});
const stopCallsBeforeCancel = n8n.calls.filter(
  (call) => call.path === "/executions/exec-9/stop" && call.method === "POST",
).length;
const cancelledOperation = await request(
  `/api/business/tasks/${cancelStopRequest.payload.operation.approvalTaskId}/cancel`,
  {
    method: "POST",
    cookie: a.cookie,
    csrf: a.csrf,
    body: {},
  },
);
assert(cancelledOperation.response.status === 202, "an owner can cancel an n8n approval task");
const cancelledView = await request(
  `/api/business/n8n/operations/${cancelStopRequest.payload.operation.id}`,
  { cookie: a.cookie },
);
assert(cancelledView.payload.operation?.status === "denied", "cancelling the task closes the operation");
assert(
  n8n.calls.filter((call) => call.path === "/executions/exec-9/stop" && call.method === "POST")
    .length === stopCallsBeforeCancel,
  "a cancelled operation never reaches n8n",
);

/* ----------------------------------------------------------- claim guard */

const stopRequest = await request("/api/business/n8n/api/executions/exec-9/stop", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { reason: "claim test" },
});
const claimedOnce = await platformStore.claimN8nOperation({
  businessId: a.business.id,
  id: stopRequest.payload.operation.id,
  now: new Date().toISOString(),
});
const claimedTwice = await platformStore.claimN8nOperation({
  businessId: a.business.id,
  id: stopRequest.payload.operation.id,
  now: new Date().toISOString(),
});
assert(claimedOnce === true && claimedTwice === false, "an n8n operation can be claimed only once");

/* --------------------------------------------------------- tenant isolation */

const statusB = await request("/api/business/n8n/api/status", { cookie: b.cookie });
assert(statusB.payload.configured === false, "tenant B has no access to tenant A's n8n key");
const workflowsB = await request("/api/business/n8n/api/workflows", { cookie: b.cookie });
assert(workflowsB.response.status === 409, "tenant B cannot read tenant A's remote workflows");
const operationB = await request(`/api/business/n8n/operations/${createRequest.payload.operation.id}`, {
  cookie: b.cookie,
});
assert(operationB.response.status === 404, "tenant B cannot read tenant A's n8n operation");
const remoteB = await request("/api/business/n8n/api/workflows/wf-1", { cookie: b.cookie });
assert(remoteB.response.status === 409, "tenant B cannot read tenant A's remote workflow");
assert(!JSON.stringify(statusB.payload).includes("n8n.test"), "tenant B does not see tenant A's base URL");

/* ------------------------------------------------------------ unavailable */

n8n.down = true;
const unavailable = await request("/api/business/n8n/api/status", { cookie: a.cookie });
assert(unavailable.response.status === 200, "an n8n outage is reported, not hidden");
assert(unavailable.payload.reachable === false, "the status states that n8n is unreachable");
const failedRead = await request("/api/business/n8n/api/workflows", { cookie: a.cookie });
assert(failedRead.response.status === 502, "a failed n8n read returns a gateway error");
n8n.down = false;

/* ------------------------------------------ key from the deploy secrets */

const serverKey = "n8n-server-secret-do-not-log";
const serverEnv = { ...env, N8N_BASE_URL: "https://n8n.test", N8N_API_KEY: serverKey };
const c = await seedTenant({
  email: "owner@n8n-c.test",
  name: "n8n Owner C",
  businessName: "Eastline Lab",
  industry: "Technology",
});
serverEnv.N8N_SERVER_BUSINESS_ID = c.business.id;

async function requestWithEnv(path, environment, options = {}) {
  const headers = {
    origin: appOrigin,
    "cf-connecting-ip": `n8n-api-env-${++sequence}`,
  };
  if (options.body !== undefined) headers["content-type"] = "application/json";
  if (options.cookie) headers.cookie = options.cookie;
  if (options.csrf) headers["x-csrf-token"] = options.csrf;
  const response = await worker.fetch(
    new Request(`${appOrigin}${path}`, {
      method: options.method || "GET",
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    }),
    environment,
  );
  const type = response.headers.get("content-type") || "";
  const payload = type.includes("application/json") ? await response.json() : await response.text();
  return { response, payload };
}

const serverView = await requestWithEnv("/api/business/n8n", serverEnv, { cookie: c.cookie });
assert(serverView.payload.connection?.source === "server", "a deploy-secret key appears as a server connection");
assert(
  serverView.payload.connection?.status === "pending" && serverView.payload.connection?.hasApiKey === true,
  "the server key is not reported as verified before a check",
);
assert(!JSON.stringify(serverView.payload).includes(serverKey), "the server key is never returned");

const adopted = await requestWithEnv("/api/business/n8n/connection/test", serverEnv, {
  method: "POST",
  cookie: c.cookie,
  csrf: c.csrf,
  body: {},
});
assert(adopted.response.status === 200, "Test n8n adopts the server key without retyping");
assert(adopted.payload.adopted === true, "the response states that the key was adopted");
assert(adopted.payload.connection?.status === "connected", "the adopted key is verified against n8n");
assert(adopted.payload.connection?.source === "stored", "the adopted key is stored, not kept in memory");

/* A corrected key file must replace the stored key, not be ignored. */
const rotatedKey = "n8n-server-secret-rotated";
const rotatedEnv = { ...serverEnv, N8N_API_KEY: rotatedKey };
const rotated = await requestWithEnv("/api/business/n8n/connection/test", rotatedEnv, {
  method: "POST",
  cookie: c.cookie,
  csrf: c.csrf,
  body: {},
});
assert(rotated.response.status === 200 && rotated.payload.rotated === true, "a new deploy key rotates the stored connection");
assert(
  n8n.calls.at(-1)?.headers["x-n8n-api-key"] === rotatedKey,
  "the test uses the new deploy key, not the stale stored key",
);

const probe = await requestWithEnv("/api/business/n8n/reachability", serverEnv, { cookie: c.cookie });
assert(probe.response.status === 200 && probe.payload.reachable === true, "the reachability probe reports the host");
assert(probe.payload.status === 200 && Number.isFinite(probe.payload.ms), "the probe reports the HTTP status and time");

const d = await seedTenant({
  email: "owner@n8n-d.test",
  name: "n8n Owner D",
  businessName: "Westline Works",
  industry: "Logistics",
});
const unboundView = await requestWithEnv("/api/business/n8n", serverEnv, { cookie: d.cookie });
assert(!unboundView.payload.connection, "an unbound business is not offered the deploy key");
const offlineEnv = { ...serverEnv, N8N_SERVER_BUSINESS_ID: d.business.id };
n8n.offline = true;
const offline = await requestWithEnv("/api/business/n8n/connection/test", offlineEnv, {
  method: "POST",
  cookie: d.cookie,
  csrf: d.csrf,
  body: {},
});
n8n.offline = false;
assert(offline.response.status === 200, "a network failure does not discard the key");
assert(offline.payload.connection?.status === "error", "an unreachable host leaves the connection in error");
assert(
  /refused the connection/i.test(offline.payload.connection?.health?.note || ""),
  "the health note names the network cause instead of hiding it",
);

/* Redirects: a same-origin 307 is followed; a cross-host target is refused
   before the API key leaves the Worker. */
n8n.redirectTo = "https://n8n.test/api/v1/workflows?limit=1";
const followed = await requestWithEnv("/api/business/n8n/connection/test", rotatedEnv, {
  method: "POST",
  cookie: c.cookie,
  csrf: c.csrf,
  body: {},
});
assert(
  followed.response.status === 200 && followed.payload.connection?.status === "connected",
  "a same-origin 307 is followed instead of reported as an outage",
);

n8n.redirectTo = "https://evil.test/api/v1/workflows";
const refusedRedirect = await requestWithEnv("/api/business/n8n/connection/test", rotatedEnv, {
  method: "POST",
  cookie: c.cookie,
  csrf: c.csrf,
  body: {},
});
assert(
  refusedRedirect.response.status === 200 &&
    /another host/i.test(refusedRedirect.payload.connection?.health?.note || ""),
  "a cross-host redirect is refused with the final URL named",
);
assert(
  !n8n.calls.some((call) => call.url.startsWith("https://evil.test")),
  "the refused redirect never reaches the other host",
);

const customBase = await requestWithEnv("/api/business/n8n/connection", serverEnv, {
  method: "POST",
  cookie: c.cookie,
  csrf: c.csrf,
  body: { baseUrl: "https://other-n8n.test" },
});
assert(customBase.response.status === 201, "an owner can store a custom base URL");
assert(
  customBase.payload.connection?.hasApiKey === false,
  "the deploy key is not carried to a custom base URL",
);
assert(Boolean(customBase.payload.webhookSecret), "a base URL change issues a new webhook secret");
assert(
  !n8n.calls.some((call) => call.url.startsWith("https://other-n8n.test")),
  "the old key never reaches the custom host",
);

const audit = await d1
  .prepare("SELECT COUNT(*) AS count FROM audit_log WHERE business_id = ? AND action LIKE 'n8n.%'")
  .bind(a.business.id)
  .first();
assert(Number(audit.count) >= 3, "n8n requests and completions are audited");

/* ======================================================================
   Automation Center: real mirror, trigger type, direct ON/OFF, execution
   detail, reporter webhook, resource snapshots and assistant commands.
   ====================================================================== */

n8n.executions.push({
  id: "exec-10",
  workflowId: "wf-1",
  status: "error",
  mode: "trigger",
  startedAt: "2026-03-02T10:00:00.000Z",
  stoppedAt: "2026-03-02T10:00:01.000Z",
  finished: true,
});

const overview = await request("/api/business/n8n/overview", { cookie: a.cookie });
assert(overview.response.status === 200, "the Automation Center overview is readable");
assert(overview.payload.company?.name === "Northline Studio", "each item carries the company name");
assert(
  (overview.payload.workflows || []).some((row) => row.id === "wf-1" && row.name === "Welcome flow"),
  "a real n8n workflow id and name are mirrored",
);
assert(
  overview.payload.workflows.every((row) => row.triggerType === "manual" && row.triggerLabel === "Manual start"),
  "the trigger type is read from the workflow nodes",
);
assert(overview.payload.counts?.total >= 1, "the overview counts the mirrored workflows");
assert(!JSON.stringify(overview.payload).includes(apiKey), "the overview never returns the API key");

const storedWorkflow = await d1
  .prepare("SELECT COUNT(*) AS count FROM n8n_remote_workflows WHERE business_id = ?")
  .bind(a.business.id)
  .first();
assert(Number(storedWorkflow.count) >= 1, "workflows are persisted in D1 for a later refresh");
const storedExecution = await d1
  .prepare("SELECT status FROM n8n_remote_executions WHERE business_id = ? AND remote_execution_id = 'exec-9'")
  .bind(a.business.id)
  .first();
assert(storedExecution?.status === "success", "execution history is persisted in D1");
const hydratedError = await d1
  .prepare("SELECT error_message FROM n8n_remote_executions WHERE business_id = ? AND remote_execution_id = 'exec-10'")
  .bind(a.business.id)
  .first();
assert(
  hydratedError?.error_message === "SMTP connection refused",
  "a failed execution reads its real error text from n8n",
);

const forced = await request("/api/business/n8n/sync", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
});
assert(forced.response.status === 200, "the owner can force a real n8n sync");
assert(forced.payload.sync?.cached === false, "a forced sync is not served from the cache");
const workflowReadsBefore = n8n.calls.filter((call) => call.path === "/workflows").length;
const cached = await request("/api/business/n8n/overview", { cookie: a.cookie });
assert(cached.payload.sync?.cached === true, "a second read inside 60 s uses the stored mirror");
assert(
  n8n.calls.filter((call) => call.path === "/workflows").length === workflowReadsBefore,
  "a cached read makes no extra n8n request",
);

const toggleOn = await request("/api/business/n8n/center/workflows/wf-new/active", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { active: true },
});
assert(toggleOn.response.status === 200, "the ON control calls n8n immediately");
assert(toggleOn.payload.confirmedByN8n === true && toggleOn.payload.active === true, "n8n confirmed the activation");
assert(n8n.workflows["wf-new"]?.active === true, "the real n8n workflow is active");
const toggledRow = await d1
  .prepare("SELECT active FROM n8n_remote_workflows WHERE business_id = ? AND remote_id = 'wf-new'")
  .bind(a.business.id)
  .first();
assert(Number(toggledRow.active) === 1, "the stored state changes only after n8n confirmed it");

const toggleBad = await request("/api/business/n8n/center/workflows/wf-new/active", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { active: "yes" },
});
assert(toggleBad.response.status === 400, "the toggle rejects a non-boolean state");

n8n.down = true;
const toggleFailed = await request("/api/business/n8n/center/workflows/wf-new/active", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { active: false },
});
n8n.down = false;
assert(toggleFailed.response.status === 502, "a failed n8n toggle returns the real upstream error");
const unchangedRow = await d1
  .prepare("SELECT active FROM n8n_remote_workflows WHERE business_id = ? AND remote_id = 'wf-new'")
  .bind(a.business.id)
  .first();
assert(Number(unchangedRow.active) === 1, "a failed toggle does not flip the stored state");

const toggleOff = await request("/api/business/n8n/center/workflows/wf-new/active", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { active: false },
});
assert(toggleOff.response.status === 200 && toggleOff.payload.active === false, "OFF is confirmed by n8n");
assert(n8n.workflows["wf-new"]?.active === false, "the real n8n workflow is inactive");

const definition = await request("/api/business/n8n/center/workflows/wf-1", { cookie: a.cookie });
assert(definition.response.status === 200, "a workflow definition is readable");
assert(definition.payload.workflow?.nodes?.[0]?.name === "Start", "the definition lists node names and types");
assert(definition.payload.workflow?.trigger?.type === "manual", "the definition reports the trigger type");
assert(
  definition.payload.executions?.some((row) => row.id === "exec-9"),
  "the definition includes stored execution history",
);
assert(
  n8n.calls.some((call) => call.path === "/executions" && call.query.get("workflowId") === "wf-1"),
  "the definition reads that workflow's own executions, not only the global window",
);
assert(
  n8n.calls.some(
    (call) => call.path === "/workflows/wf-new/activate" && call.body === "{}",
  ),
  "activation sends an empty JSON body to the legacy endpoint",
);
assert(!JSON.stringify(definition.payload).includes(apiKey), "the definition never returns the API key");

const executionDetail = await request("/api/business/n8n/center/executions/exec-9", { cookie: a.cookie });
assert(executionDetail.response.status === 200, "an execution can be read from n8n");
assert(executionDetail.payload.execution?.status === "success", "the execution status is real");
assert(executionDetail.payload.execution?.lastNodeExecuted === "Respond to Webhook", "the last node is reported");
assert(
  !JSON.stringify(executionDetail.payload).includes("X-N8N-API-KEY") &&
    !JSON.stringify(executionDetail.payload).includes(apiKey),
  "the execution detail never leaks the key",
);

/* ---------------------------------------------------- execution reporter */

const connectionRow = await d1
  .prepare("SELECT id FROM n8n_connections WHERE business_id = ?")
  .bind(a.business.id)
  .first();
const reporterSecret = connected.payload.webhookSecret;
const reporterBody = JSON.stringify({
  executionId: "7788",
  workflowId: "wf-1",
  workflowName: "Welcome flow",
  status: "error",
  startedAt: "2026-04-01T09:00:00.000Z",
  stoppedAt: "2026-04-01T09:00:03.000Z",
  error: "SMTP connection refused",
  final: true,
});
const reporterResponse = await worker.fetch(
  new Request(`${appOrigin}/api/webhooks/n8n/executions/${connectionRow.id}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-avenoris-token": reporterSecret },
    body: reporterBody,
  }),
  env,
);
const reporterPayload = await reporterResponse.json();
assert(reporterResponse.status === 200, "a signed execution event is accepted");
assert(reporterPayload.status === "error" && reporterPayload.duplicate === false, "the event records a real failure");
const reporterRow = await d1
  .prepare("SELECT status, error_message FROM n8n_remote_executions WHERE business_id = ? AND remote_execution_id = '7788'")
  .bind(a.business.id)
  .first();
assert(reporterRow?.status === "error" && reporterRow.error_message === "SMTP connection refused", "the execution error is stored");
const workflowError = await d1
  .prepare("SELECT last_error FROM n8n_remote_workflows WHERE business_id = ? AND remote_id = 'wf-1'")
  .bind(a.business.id)
  .first();
assert(workflowError?.last_error === "SMTP connection refused", "the workflow row shows the real last error");

const duplicateReporter = await worker.fetch(
  new Request(`${appOrigin}/api/webhooks/n8n/executions/${connectionRow.id}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-avenoris-token": reporterSecret },
    body: reporterBody,
  }),
  env,
);
assert((await duplicateReporter.json()).duplicate === true, "a duplicate execution event is ignored");
const reporterCount = await d1
  .prepare("SELECT COUNT(*) AS count FROM n8n_remote_executions WHERE business_id = ? AND remote_execution_id = '7788'")
  .bind(a.business.id)
  .first();
assert(Number(reporterCount.count) === 1, "a duplicate event creates no second execution row");

const hmacTimestamp = String(Date.now());
const hmacSignature = await signN8nPayload(reporterSecret, hmacTimestamp, JSON.stringify({
  executionId: "7789",
  workflowId: "wf-1",
  status: "success",
  final: true,
}));
const hmacEvent = await worker.fetch(
  new Request(`${appOrigin}/api/webhooks/n8n/executions/${connectionRow.id}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-avenoris-timestamp": hmacTimestamp,
      "x-avenoris-signature": hmacSignature,
    },
    body: JSON.stringify({ executionId: "7789", workflowId: "wf-1", status: "success", final: true }),
  }),
  env,
);
assert(hmacEvent.status === 200, "an HMAC-signed execution event is accepted");

const forgedEvent = await worker.fetch(
  new Request(`${appOrigin}/api/webhooks/n8n/executions/${connectionRow.id}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-avenoris-token": "not-the-secret" },
    body: reporterBody,
  }),
  env,
);
assert(forgedEvent.status === 401, "an unsigned execution event is rejected before any write");

/* ------------------------------------------------------ VPS resource data */

const metricsKey = await request("/api/business/vps/metrics/token", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {},
});
assert(metricsKey.response.status === 200 && metricsKey.payload.token, "the owner can create a metrics key");
assert(metricsKey.payload.url?.includes("/api/vps/metrics?workspace="), "the key response includes the real ingest URL");
const metricBody = JSON.stringify({
  host: "hetzner-avenoris",
  ramTotalMb: 3788,
  ramUsedMb: 3300,
  ramAvailableMb: 488,
  swapTotalMb: 2048,
  swapUsedMb: 120,
  cpuPercent: 22.5,
  cpuCores: 2,
  load1: 0.8,
  load5: 0.6,
  load15: 0.4,
  diskTotalMb: 76000,
  diskUsedMb: 70000,
  diskAvailableMb: 6000,
  diskMount: "/",
  n8nService: "active",
  n8nRssMb: 420,
  uptimeSeconds: 86400,
});
const ingest = await worker.fetch(
  new Request(`${appOrigin}/api/vps/metrics?workspace=${a.business.id}`, {
    method: "POST",
    headers: {
      origin: appOrigin,
      "cf-connecting-ip": "metrics-agent-1",
      "content-type": "application/json",
      "x-avenoris-metrics-key": metricsKey.payload.token,
    },
    body: metricBody,
  }),
  env,
);
assert(ingest.status === 200, "a snapshot with the key is stored");
const wrongKey = await worker.fetch(
  new Request(`${appOrigin}/api/vps/metrics?workspace=${a.business.id}`, {
    method: "POST",
    headers: {
      origin: appOrigin,
      "cf-connecting-ip": "metrics-agent-2",
      "content-type": "application/json",
      "x-avenoris-metrics-key": "wrong-key",
    },
    body: metricBody,
  }),
  env,
);
assert(wrongKey.status === 401, "a snapshot with a wrong key is rejected");
const impossibleSwap = await worker.fetch(
  new Request(`${appOrigin}/api/vps/metrics?workspace=${a.business.id}`, {
    method: "POST",
    headers: {
      origin: appOrigin,
      "cf-connecting-ip": "metrics-agent-3",
      "content-type": "application/json",
      "x-avenoris-metrics-key": metricsKey.payload.token,
    },
    body: JSON.stringify({ ...JSON.parse(metricBody), swapUsedMb: 99999 }),
  }),
  env,
);
assert(impossibleSwap.status === 400, "impossible swap or disk numbers are rejected");

const resourceView = await request("/api/business/vps/metrics", { cookie: a.cookie });
assert(resourceView.response.status === 200, "the resource overview is readable");
assert(resourceView.payload.state === "live", "a fresh snapshot is labelled live");
assert(resourceView.payload.snapshot?.ram?.usedMb === 3300, "RAM comes from the snapshot, not an estimate");
assert(resourceView.payload.snapshot?.ram?.percent === 87.1, "the RAM percentage is computed from the real total");
assert(resourceView.payload.snapshot?.cpu?.percent === 22.5, "CPU comes from the snapshot");
assert(resourceView.payload.snapshot?.n8n?.service === "active", "the n8n service state comes from systemd");
assert(
  (resourceView.payload.warnings || []).some((warning) => warning.level === "critical"),
  "high RAM and disk produce a real warning"
);
assert(!JSON.stringify(resourceView.payload).includes(metricsKey.payload.token), "the metrics key is never returned after creation");

/* ------------------------------------------------------------ assistant */

const assistantList = await request("/api/business/assistant", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { instruction: "Show me all active automations" },
});
assert(assistantList.response.status === 200, "the assistant answers an n8n list request without an AI provider");
assert(assistantList.payload.mode === "answer", "the command returns a deterministic answer");
assert(/Welcome flow/.test(assistantList.payload.answer), "the answer lists real n8n workflow names");
assert(!JSON.stringify(assistantList.payload).includes(apiKey), "the assistant never echoes the API key");

const assistantFailure = await request("/api/business/assistant", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { instruction: "Why did Welcome flow fail?" },
});
assert(assistantFailure.response.status === 200, "the assistant diagnoses a failing workflow");
assert(/SMTP connection refused/.test(assistantFailure.payload.answer), "the diagnosis uses the stored n8n error");

const assistantToggle = await request("/api/business/assistant", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { instruction: "Turn off Welcome flow in n8n" },
});
assert(assistantToggle.response.status === 200, "the assistant can change n8n state");
assert(/is now inactive/.test(assistantToggle.payload.answer), "the assistant reports the confirmed state");
assert(n8n.workflows["wf-1"]?.active === false, "the assistant change reached the real n8n workflow");

const assistantCreate = await request("/api/business/assistant", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { instruction: "Create an automation that notifies me when a new lead arrives" },
});
assert(assistantCreate.response.status === 200, "the assistant answers a creation request");
assert(/did not create it yet/i.test(assistantCreate.payload.answer), "a notification without a channel is not faked");
assert(!n8n.calls.some((call) => call.method === "POST" && call.path === "/workflows" && call.query.get("assistant")), "no unapproved workflow was created");

/* ---------------------------------------------------------- isolation */

const overviewB = await request("/api/business/n8n/overview", { cookie: b.cookie });
assert(overviewB.response.status === 200 && overviewB.payload.connection === null, "tenant B has no n8n connection in the center");
assert((overviewB.payload.workflows || []).length === 0, "tenant B sees no workflow from tenant A");
const toggleB = await request("/api/business/n8n/center/workflows/wf-1/active", {
  method: "POST",
  cookie: b.cookie,
  csrf: b.csrf,
  body: { active: false },
});
assert(toggleB.response.status === 409, "tenant B cannot toggle tenant A's workflow");
const metricsB = await request("/api/business/vps/metrics", { cookie: b.cookie });
assert(metricsB.payload.snapshot === null, "tenant B sees no server snapshot from tenant A");

const syncAudit = await d1
  .prepare("SELECT COUNT(*) AS count FROM audit_log WHERE business_id = ? AND action LIKE 'n8n.workflow_%'")
  .bind(a.business.id)
  .first();
assert(Number(syncAudit.count) >= 2, "each activation change is audited");

/* A workflow removed in n8n stays visible with its history and is marked. It is
   not silently deleted and it is not called again. */
await d1
  .prepare("UPDATE n8n_remote_workflows SET active = 1 WHERE business_id = ? AND remote_id = 'wf-new'")
  .bind(a.business.id)
  .run();
delete n8n.workflows["wf-new"];
const resync = await request("/api/business/n8n/sync", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
});
assert(resync.response.status === 200, "a sync after a remote deletion completes");
const removedRow = await d1
  .prepare("SELECT remote_missing FROM n8n_remote_workflows WHERE business_id = ? AND remote_id = 'wf-new'")
  .bind(a.business.id)
  .first();
assert(Number(removedRow.remote_missing) === 1, "a workflow removed in n8n is marked, not deleted");
const afterRemoval = await request("/api/business/n8n/overview", { cookie: a.cookie });
const removedView = (afterRemoval.payload.workflows || []).find((row) => row.id === "wf-new");
assert(removedView?.missing === true, "the removed workflow stays visible with its stored state");
assert(removedView?.active === false, "a removed workflow is never shown as active");
assert(
  afterRemoval.payload.counts.active === (afterRemoval.payload.workflows || []).filter((row) => row.active).length,
  "the active count excludes removed workflows",
);

/* The assistant can prepare a real workflow, but it still goes through the
   approval gate before n8n sees it. */
const assistantScaffold = await request("/api/business/assistant", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { instruction: "Create an n8n workflow called Lead intake webhook" },
});
assert(assistantScaffold.response.status === 200, "the assistant prepares an explicit workflow request");
assert(assistantScaffold.payload.pendingApproval === true, "the prepared workflow waits for approval");
const scaffoldTask = assistantScaffold.payload.operation?.approvalTaskId;
assert(Boolean(scaffoldTask), "the prepared workflow stores an approval task");
const scaffoldCalls = n8n.calls.filter((call) => call.method === "POST" && call.path === "/workflows").length;
const approvedScaffold = await request(`/api/business/tasks/${scaffoldTask}/decision`, {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { decision: "approve" },
});
assert(approvedScaffold.payload.n8nOperation?.status === "completed", "the approved workflow reaches n8n");
assert(
  n8n.calls.filter((call) => call.method === "POST" && call.path === "/workflows").length === scaffoldCalls + 1,
  "exactly one real workflow is created after approval",
);
assert(
  Object.values(n8n.workflows).some((workflow) => workflow.name === "Lead intake webhook"),
  "the created workflow carries the requested name",
);
const reappeared = await request("/api/business/n8n/sync", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
});
assert(reappeared.response.status === 200, "a sync after a workflow reappears completes");
const reappearedRow = await d1
  .prepare("SELECT remote_missing, name FROM n8n_remote_workflows WHERE business_id = ? AND remote_id = 'wf-new'")
  .bind(a.business.id)
  .first();
assert(Number(reappearedRow.remote_missing) === 0, "a workflow that reappears is no longer marked removed");
assert(reappearedRow.name === "Lead intake webhook", "the reappeared workflow takes n8n's current name");

console.log(`\n n8n API checks passed: ${passed} assertions. No external network call was made.`);
