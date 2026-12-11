/* Real n8n public-API client.

   This is separate from the webhook mapping layer in n8n.js. It talks to the
   documented n8n REST API (`GET/POST /api/v1/workflows`, `/executions`, ...)
   with the tenant's encrypted API key, which never leaves this module's
   request headers.

   Safety rules enforced here, not in the browser:
   - the base URL is re-validated as a public HTTPS origin on every call;
   - reads run immediately;
   - creating, updating, deleting, publishing, executing, retrying and
     stopping a workflow create a persisted n8n_operations row and an approval
     task, and run exactly once after the owner approves;
   - a timeout is never retried automatically for an external action;
   - nothing is reported as executed without an HTTP result from n8n.
*/

import { openJson } from "./crypto.js";
import { assertPublicHttpsUrl } from "./net.js";
import { N8nError, networkReason, serverN8nCredentials, serverN8nKeyFor } from "./n8n.js";

const TIMEOUT_MS = 20000;
const MAX_BODY_BYTES = 200 * 1024;

export class N8nApiError extends N8nError {
  constructor(code, message, status = 502, detail = null) {
    super(code, message, status, detail);
    this.name = "N8nApiError";
  }
}

function cleanBase(baseUrl) {
  const url = assertPublicHttpsUrl(baseUrl, {
    code: "N8N_URL_INVALID",
    message: "A valid HTTPS n8n base URL is required.",
  });
  const path = url.pathname.replace(/\/+$/, "");
  const root = path.endsWith("/api/v1") ? path : `${path}/api/v1`.replace(/\/+/g, "/");
  return `${url.origin}${root}`;
}

async function connectionFor(platformStore, env, businessId) {
  const row = await platformStore.getN8nConnection(businessId).catch(() => null);
  if (row?.status === "disabled") {
    throw new N8nApiError("N8N_DISABLED", "This n8n connection is disabled.", 409);
  }
  /* A typed per-tenant key wins. The deploy key is usable only for its bound
     business and base URL; never combine it with a tenant-supplied URL. */
  const stored = row?.api_key_enc ? await openJson(env, row.api_key_enc).catch(() => null) : null;
  const server = serverN8nCredentials(env);
  const baseUrl = row?.base_url || "";
  const serverKey = serverN8nKeyFor(env, businessId, baseUrl || server.baseUrl);
  const effectiveBase = baseUrl || (serverKey ? server.baseUrl : "");
  const apiKey = stored?.apiKey || serverKey;
  if (!effectiveBase) {
    throw new N8nApiError("N8N_NOT_CONNECTED", "No n8n connection is configured.", 409);
  }
  if (!apiKey) {
    throw new N8nApiError(
      "N8N_KEY_MISSING",
      "No n8n API key is available. Save an API key for this connection.",
      409,
    );
  }
  return { row, apiKey, base: cleanBase(effectiveBase) };
}

function operationErrorText(error) {
  const status = Number(error?.detail?.status || 0);
  const said = String(error?.detail?.n8nMessage || "").trim();
  let text = String(error?.message || "The n8n operation failed.");
  if (status && !text.includes(`HTTP ${status}`)) text += ` (HTTP ${status})`;
  if (said && !text.includes(said)) text += ` n8n said: ${said}`;
  return text.replace(/\s+/g, " ").trim().slice(0, 320);
}

function sanitizeMessage(text) {
  return String(text || "")
    .replace(/X-N8N-API-KEY[^\s]*/gi, "X-N8N-API-KEY [redacted]")
    .replace(/api[_-]?key["'\s:=]+[A-Za-z0-9._-]{8,}/gi, "api key [redacted]")
    .slice(0, 300);
}

async function request(base, apiKey, { method = "GET", path, body, idempotencyKey }) {
  const url = `${base}${path}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const headers = { "X-N8N-API-KEY": apiKey, accept: "application/json" };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (idempotencyKey) headers["Idempotency-Key"] = String(idempotencyKey).slice(0, 120);
  try {
    const response = await fetch(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
      redirect: "manual",
    });
    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { raw: text.slice(0, 1000) };
    }
    if (response.status === 401 || response.status === 403) {
      throw new N8nApiError(
        "N8N_AUTH_FAILED",
        "n8n rejected the API key or the key lacks a required scope.",
        502,
        { status: response.status, n8nMessage: sanitizeMessage(data?.message) },
      );
    }
    if (response.status === 404) {
      throw new N8nApiError(
        "N8N_NOT_FOUND",
        "n8n does not expose this resource or endpoint on the connected version.",
        404,
        { status: 404, n8nMessage: sanitizeMessage(data?.message) },
      );
    }
    if (response.status === 429) {
      throw new N8nApiError("N8N_RATE_LIMITED", "n8n is rate limiting requests.", 429, {
        retryAfter: response.headers.get("retry-after"),
      });
    }
    if (!response.ok) {
      throw new N8nApiError(
        response.status >= 500 ? "N8N_UNAVAILABLE" : "N8N_REQUEST_REJECTED",
        response.status >= 500
          ? `n8n returned HTTP ${response.status}.`
          : `n8n rejected the request (HTTP ${response.status}).`,
        response.status >= 500 ? 502 : 400,
        { status: response.status, n8nMessage: sanitizeMessage(data?.message) },
      );
    }
    return { status: response.status, data };
  } catch (error) {
    if (error instanceof N8nError) throw error;
    if (error?.name === "AbortError") {
      throw new N8nApiError("N8N_TIMEOUT", "n8n did not answer before the timeout.", 504);
    }
    const reason = networkReason(error);
    throw new N8nApiError(
      "N8N_UNREACHABLE",
      `n8n could not be reached (${reason}).`,
      502,
      { reason },
    );
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------------------------------------------- reads */

export async function n8nApiStatus({ platformStore, env, businessId }) {
  const connection = await platformStore.getN8nConnection(businessId).catch(() => null);
  const base = {
    ok: true,
    configured: Boolean(connection?.api_key_enc),
    baseUrl: connection?.base_url || null,
    connectionStatus: connection?.status || "not_connected",
    hasApiKey: Boolean(connection?.api_key_enc),
    checkedAt: new Date().toISOString(),
  };
  if (!connection?.api_key_enc) return { ...base, reachable: false, note: "Connect n8n with an API key." };
  try {
    const { base: apiBase, apiKey } = await connectionFor(platformStore, env, businessId);
    const result = await request(apiBase, apiKey, { path: "/workflows?limit=1" });
    const count = Number(result.data?.count);
    return {
      ...base,
      reachable: true,
      /* n8n 2.x omits count from the list response. Do not report the page
         size as the total; an unknown count is shown as unknown. */
      workflowCount: Number.isFinite(count) ? count : null,
      note: "n8n answered the workflow API.",
      capabilities: {
        workflows: true,
        executions: true,
        scopesUnknown:
          "n8n does not report API key scopes. A missing scope returns 403 when that operation is attempted.",
      },
    };
  } catch (error) {
    return {
      ...base,
      reachable: false,
      error: { code: error.code || "N8N_UNREACHABLE", message: error.message },
    };
  }
}

function workflowSummary(workflow) {
  return {
    id: String(workflow.id),
    name: String(workflow.name || "Untitled workflow"),
    active: Boolean(workflow.active),
    archived: Boolean(workflow.isArchived ?? workflow.archived),
    createdAt: workflow.createdAt || null,
    updatedAt: workflow.updatedAt || null,
    nodeCount: Array.isArray(workflow.nodes) ? workflow.nodes.length : null,
    tags: Array.isArray(workflow.tags)
      ? workflow.tags.map((tag) => (typeof tag === "string" ? tag : tag?.name)).filter(Boolean)
      : [],
  };
}

export async function listRemoteWorkflowsApi({ platformStore, env, businessId, cursor = "" }) {
  const { base, apiKey } = await connectionFor(platformStore, env, businessId);
  const params = new URLSearchParams({ limit: "100" });
  if (cursor) params.set("cursor", String(cursor).slice(0, 300));
  const result = await request(base, apiKey, { path: `/workflows?${params.toString()}` });
  const rows = Array.isArray(result.data?.data) ? result.data.data : [];
  return {
    ok: true,
    workflows: rows.map(workflowSummary),
    nextCursor: result.data?.nextCursor || null,
    fetchedAt: new Date().toISOString(),
  };
}

export async function getRemoteWorkflowApi({ platformStore, env, businessId, workflowId }) {
  const { base, apiKey } = await connectionFor(platformStore, env, businessId);
  const result = await request(base, apiKey, {
    path: `/workflows/${encodeURIComponent(workflowId)}`,
  });
  return { ok: true, workflow: result.data, fetchedAt: new Date().toISOString() };
}

export async function listRemoteExecutionsApi({
  platformStore,
  env,
  businessId,
  limit = 25,
  workflowId = "",
  status = "",
  cursor = "",
}) {
  const { base, apiKey } = await connectionFor(platformStore, env, businessId);
  const bounded = Math.min(Math.max(Number(limit) || 25, 1), 100);
  const params = new URLSearchParams({ limit: String(bounded), includeData: "false" });
  if (workflowId) params.set("workflowId", String(workflowId));
  if (status) params.set("status", String(status));
  if (cursor) params.set("cursor", String(cursor).slice(0, 300));
  const result = await request(base, apiKey, { path: `/executions?${params.toString()}` });
  const rows = Array.isArray(result.data?.data) ? result.data.data : [];
  return {
    ok: true,
    executions: rows.map((execution) => ({
      id: String(execution.id),
      workflowId: execution.workflowId ? String(execution.workflowId) : null,
      status: execution.status || "unknown",
      mode: execution.mode || null,
      startedAt: execution.startedAt || null,
      stoppedAt: execution.stoppedAt || null,
      finished: Boolean(execution.finished),
      retryOf: execution.retryOf || null,
      retrySuccessId: execution.retrySuccessId || null,
    })),
    nextCursor: result.data?.nextCursor || null,
    fetchedAt: new Date().toISOString(),
  };
}

export async function getRemoteExecutionApi({
  platformStore,
  env,
  businessId,
  executionId,
  includeData = true,
}) {
  const { base, apiKey } = await connectionFor(platformStore, env, businessId);
  const params = new URLSearchParams({ includeData: includeData ? "true" : "false" });
  const result = await request(base, apiKey, {
    path: `/executions/${encodeURIComponent(executionId)}?${params.toString()}`,
  });
  return { ok: true, execution: result.data, fetchedAt: new Date().toISOString() };
}

/* -------------------------------------------------------- approval-gated ops */

export const APPROVAL_REQUIRED_KINDS = Object.freeze([
  "create",
  "update",
  "delete",
  "activate",
  "deactivate",
  "execute",
  "retry",
  "stop",
]);

const OPERATION_LABELS = Object.freeze({
  create: "Create n8n workflow",
  update: "Update n8n workflow",
  delete: "Delete n8n workflow",
  activate: "Publish n8n workflow",
  deactivate: "Unpublish n8n workflow",
  execute: "Run n8n workflow",
  retry: "Retry n8n execution",
  stop: "Stop n8n execution",
});

export function n8nOperationView(row) {
  if (!row) return null;
  let input = {};
  let result = {};
  try {
    input = JSON.parse(row.input_json || "{}");
  } catch {
    input = {};
  }
  try {
    result = JSON.parse(row.result_json || "{}");
  } catch {
    result = {};
  }
  return {
    id: row.id,
    kind: row.kind,
    label: OPERATION_LABELS[row.kind] || row.kind,
    remoteId: row.remote_id,
    status: row.status,
    approvalTaskId: row.approval_task_id,
    input,
    result,
    error: row.error,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    finishedAt: row.finished_at,
  };
}

function cleanWorkflowPayload(input) {
  const body = input && typeof input === "object" ? input : {};
  const name = typeof body.name === "string" ? body.name.trim().slice(0, 120) : "";
  const nodes = Array.isArray(body.nodes) ? body.nodes : null;
  const connections = body.connections && typeof body.connections === "object" ? body.connections : {};
  const settings = body.settings && typeof body.settings === "object" ? body.settings : {};
  if (nodes) {
    if (nodes.length > 200) {
      throw new N8nApiError("N8N_WORKFLOW_TOO_LARGE", "A workflow can have at most 200 nodes.", 400);
    }
    const serialized = JSON.stringify({ nodes, connections, settings });
    if (serialized.length > MAX_BODY_BYTES) {
      throw new N8nApiError("N8N_WORKFLOW_TOO_LARGE", "The workflow definition is too large.", 413);
    }
  }
  return { name, nodes, connections, settings };
}

export async function requestN8nOperation({
  platformStore,
  store,
  env,
  membership,
  userId,
  kind,
  remoteId = "",
  input = {},
  idempotencyKey = "",
  now = new Date().toISOString(),
}) {
  const businessId = membership.business_id;
  if (!OPERATION_LABELS[kind]) {
    throw new N8nApiError("N8N_OPERATION_UNKNOWN", "Unknown n8n operation.", 400);
  }
  if (kind !== "create" && !String(remoteId || "").trim()) {
    throw new N8nApiError(
      "N8N_REMOTE_ID_REQUIRED",
      "An n8n workflow or execution id is required for this operation.",
      400,
    );
  }
  if (idempotencyKey) {
    const existing = await platformStore.findN8nOperationByIdempotency(businessId, idempotencyKey);
    if (existing) {
      return { operation: n8nOperationView(existing), reused: true };
    }
  }
  const connection = await platformStore.getN8nConnection(businessId);
  if (!connection) {
    throw new N8nApiError("N8N_NOT_CONNECTED", "Connect n8n before managing workflows.", 409);
  }
  const cleaned =
    kind === "create" || kind === "update" ? cleanWorkflowPayload(input) : cleanOperationInput(kind, input);
  if (kind === "execute") {
    /* Resolve the real destination before the approval task exists. A stale
       node then fails here, not after the owner approved the run. */
    const remote = await getRemoteWorkflowApi({
      platformStore,
      env,
      businessId,
      workflowId: String(remoteId || "").trim(),
    });
    const plan = executionPlan(remote.workflow, cleaned.destinationNode);
    cleaned.destinationNode = plan.nodeName;
    cleaned.triggerNode = plan.trigger?.name || "";
    cleaned.triggerStart = plan.trigger?.start || "";
  }
  if ((kind === "create" || kind === "update") && !cleaned.name) {
    throw new N8nApiError("N8N_WORKFLOW_NAME_REQUIRED", "A workflow name is required.", 400);
  }
  if (kind === "create" && !cleaned.nodes) {
    throw new N8nApiError(
      "N8N_WORKFLOW_NODES_REQUIRED",
      "A workflow definition with at least one node is required.",
      400,
    );
  }
  const operationId = crypto.randomUUID();
  const taskId = crypto.randomUUID();
  const label = OPERATION_LABELS[kind];
  const operation = await platformStore.createN8nOperation({
    id: operationId,
    businessId,
    kind,
    remoteId: String(remoteId || "").trim() || null,
    input: cleaned,
    status: "pending_approval",
    approvalTaskId: taskId,
    idempotencyKey: idempotencyKey || null,
    userId,
    now,
  });
  await platformStore.createTask({
    id: taskId,
    businessId,
    userId,
    agentId: null,
    title: `${label} approval`,
    prompt: `${label}${remoteId ? ` (${remoteId})` : ""} requires an owner decision before it reaches n8n.`,
    now,
  });
  await platformStore.finishTask({
    id: taskId,
    businessId,
    status: "needs_approval",
    output: null,
    approval: {
      kind: "n8n.operation",
      operationId,
      action: kind,
      remoteId: String(remoteId || "") || null,
      summary: `${label}${cleaned.name ? `: ${cleaned.name}` : ""}${
        kind === "execute" && cleaned.destinationNode
          ? ` (${cleaned.triggerStart || "unknown"} start, run to ${cleaned.destinationNode}${
              cleaned.payload && Object.keys(cleaned.payload).length ? ", with input" : ""
            })`
          : ""
      }`,
      policy:
        kind === "execute" || kind === "retry" || kind === "activate"
          ? "Workflow execution and publication can cause external effects and always need owner approval."
          : "This n8n change is recorded and needs owner approval before it runs.",
      input: summariseInput(kind, cleaned),
    },
    now,
  });
  await platformStore.addActivity({
    businessId,
    actorUserId: userId,
    kind: "approval",
    detail: `${label} is waiting for an owner decision.`,
    now,
  });
  await store.audit({
    actorUserId: userId,
    businessId,
    action: "n8n.operation_requested",
    targetType: "n8n_operation",
    targetId: operationId,
    metadata: { kind, remoteId: String(remoteId || "") || null },
    now,
  });
  return { operation: n8nOperationView(operation), reused: false };
}

function cleanOperationInput(kind, input) {
  const body = input && typeof input === "object" ? input : {};
  if (kind === "execute") {
    const rawPayload = body.payload;
    if (
      rawPayload !== undefined &&
      (rawPayload === null || typeof rawPayload !== "object" || Array.isArray(rawPayload))
    ) {
      throw new N8nApiError("N8N_PAYLOAD_INVALID", "payload must be a JSON object.", 400);
    }
    const payload = rawPayload || {};
    if (JSON.stringify(payload).length > 64 * 1024) {
      throw new N8nApiError("N8N_PAYLOAD_TOO_LARGE", "The run payload is larger than 64 KiB.", 413);
    }
    return {
      destinationNode: typeof body.destinationNode === "string" ? body.destinationNode.trim().slice(0, 200) : "",
      payload,
      note: "n8n starts a manual run of the saved workflow and stops at the destination node. It does not wait for the run to finish.",
    };
  }
  if (kind === "retry") {
    return { loadWorkflow: body.loadWorkflow !== false };
  }
  if (kind === "stop") {
    return { reason: typeof body.reason === "string" ? body.reason.slice(0, 200) : "owner request" };
  }
  return {};
}

/* n8n's public run API needs a destination node. Pick the end of a linear
   workflow; otherwise ask for a node instead of guessing a branch and silently
   skipping the other one. */
function nodeTypeName(node) {
  return String(node?.type || "").split(".").pop() || "";
}

function isTriggerNode(node) {
  const short = nodeTypeName(node);
  return /Trigger$/.test(short) || ["webhook", "start", "cron", "manual"].includes(short);
}

function reachableNodes(startName, outgoing) {
  const reached = new Set();
  const queue = [startName];
  while (queue.length) {
    const name = queue.shift();
    if (reached.has(name)) continue;
    reached.add(name);
    for (const next of outgoing.get(name) || []) if (!reached.has(next)) queue.push(next);
  }
  return reached;
}

function triggerStart(node) {
  const short = nodeTypeName(node);
  if (short === "manualTrigger") return "manual";
  if (short === "webhook") return "webhook";
  return "event";
}

function triggerView(node) {
  if (!node) return null;
  return {
    name: String(node.name),
    start: triggerStart(node),
    method: String(node.parameters?.httpMethod || "POST").toUpperCase(),
  };
}

function executionPlan(workflow, requestedNode = "") {
  const allNodes = Array.isArray(workflow?.nodes) ? workflow.nodes : [];
  const nodes = allNodes.filter(
    (node) => node?.name && !node.disabled && !/stickyNote/i.test(String(node.type || "")),
  );
  const names = nodes.map((node) => String(node.name));
  if (!names.length) {
    throw new N8nApiError("N8N_WORKFLOW_EMPTY", "This workflow has no enabled nodes to run.", 400);
  }
  const known = new Set(names);
  const outgoing = new Map(names.map((name) => [name, []]));
  for (const [from, connections] of Object.entries(workflow?.connections || {})) {
    if (!known.has(from)) continue;
    for (const branches of Object.values(connections || {})) {
      for (const branch of Array.isArray(branches) ? branches : []) {
        for (const target of Array.isArray(branch) ? branch : []) {
          if (known.has(target?.node)) outgoing.get(from).push(String(target.node));
        }
      }
    }
  }
  /* Prefer a manual start, then a webhook: n8n can run both from the public
     run API, while a schedule or app trigger needs an external event. */
  const rank = (node) => {
    const start = triggerStart(node);
    return start === "manual" ? 0 : start === "webhook" ? 1 : 2;
  };
  const triggerNodes = nodes.filter(isTriggerNode).sort((a, b) => rank(a) - rank(b));
  const reachSets = triggerNodes.map((node) => ({
    node,
    reached: reachableNodes(String(node.name), outgoing),
  }));
  const requested = String(requestedNode || "").trim();
  if (requested) {
    if (!names.includes(requested)) {
      throw new N8nApiError(
        "N8N_DESTINATION_UNKNOWN",
        `n8n has no enabled node named "${requested}".`,
        400,
        { nodes: names.slice(0, 40) },
      );
    }
    const trigger = reachSets.find((entry) => entry.reached.has(requested))?.node || null;
    return { nodeName: requested, mode: "inclusive", trigger: triggerView(trigger) };
  }
  const reached = new Set();
  if (reachSets.length) {
    for (const entry of reachSets) for (const name of entry.reached) reached.add(name);
  } else {
    for (const name of names) reached.add(name);
  }
  const terminals = [...reached].filter((name) => (outgoing.get(name) || []).length === 0);
  if (terminals.length === 1) {
    const trigger = reachSets.find((entry) => entry.reached.has(terminals[0]))?.node || null;
    return { nodeName: terminals[0], mode: "inclusive", trigger: triggerView(trigger) };
  }
  const candidates = (terminals.length ? terminals : [...reached]).slice(0, 40);
  throw new N8nApiError(
    "N8N_DESTINATION_REQUIRED",
    terminals.length
      ? `This workflow has several end nodes (${candidates.slice(0, 6).join(", ")}${candidates.length > 6 ? ", ..." : ""}). Send destinationNode with one node name.`
      : "This workflow has no end node to run to. Send destinationNode with one node name.",
    400,
    { candidates },
  );
}

/* A webhook trigger normally waits for an HTTP event. The official run API
   accepts run data for that trigger instead, so the workflow executes inside
   n8n with the same body/query shape and a real execution id. */
function runDataForTrigger(trigger, payload) {
  if (!trigger || trigger.start !== "webhook") return {};
  const json = {
    headers: {},
    params: {},
    query: trigger.method === "GET" ? payload : {},
    body: trigger.method === "GET" ? {} : payload,
  };
  return {
    [trigger.name]: [
      {
        startTime: Date.now(),
        executionTime: 0,
        source: [],
        data: { main: [[{ json }]] },
      },
    ],
  };
}

async function readExecutionSnapshot(base, apiKey, executionId) {
  const result = await request(base, apiKey, {
    path: `/executions/${encodeURIComponent(executionId)}?includeData=true`,
  });
  const execution = result.data || {};
  const resultData = execution?.data?.resultData || execution?.resultData || {};
  const error = resultData?.error || execution?.error || null;
  return {
    id: executionId,
    workflowId: execution.workflowId ? String(execution.workflowId) : null,
    status: execution.status ? String(execution.status) : null,
    finished: Boolean(execution.finished),
    mode: execution.mode || null,
    startedAt: execution.startedAt || null,
    stoppedAt: execution.stoppedAt || null,
    lastNodeExecuted: resultData?.lastNodeExecuted || null,
    error: error?.message
      ? {
          message: sanitizeMessage(error.message).slice(0, 400),
          node: error?.node?.name ? String(error.node.name).slice(0, 120) : null,
        }
      : null,
  };
}

function summariseInput(kind, input) {
  if (kind === "create" || kind === "update") {
    return {
      name: input.name,
      nodes: Array.isArray(input.nodes) ? input.nodes.length : 0,
    };
  }
  return input;
}

async function dispatchOperation({ platformStore, env, businessId, operation }) {
  const { base, apiKey } = await connectionFor(platformStore, env, businessId);
  let input = {};
  try {
    input = JSON.parse(operation.input_json || "{}");
  } catch {
    input = {};
  }
  const remoteId = operation.remote_id;
  switch (operation.kind) {
    case "create": {
      const result = await request(base, apiKey, {
        method: "POST",
        path: "/workflows",
        body: {
          name: input.name,
          nodes: input.nodes,
          connections: input.connections || {},
          settings: input.settings || {},
        },
        idempotencyKey: operation.id,
      });
      return { workflow: workflowSummary(result.data), status: result.status };
    }
    case "update": {
      const result = await request(base, apiKey, {
        method: "PUT",
        path: `/workflows/${encodeURIComponent(remoteId)}`,
        body: {
          name: input.name,
          ...(input.nodes ? { nodes: input.nodes } : {}),
          ...(input.connections ? { connections: input.connections } : {}),
          ...(input.settings ? { settings: input.settings } : {}),
        },
      });
      return { workflow: workflowSummary(result.data), status: result.status };
    }
    case "delete": {
      const result = await request(base, apiKey, {
        method: "DELETE",
        path: `/workflows/${encodeURIComponent(remoteId)}`,
      });
      return { deleted: true, status: result.status };
    }
    case "activate":
    case "deactivate": {
      const primary = operation.kind === "activate" ? "activate" : "deactivate";
      const modern = operation.kind === "activate" ? "publish" : "unpublish";
      let result;
      try {
        result = await request(base, apiKey, {
          method: "POST",
          path: `/workflows/${encodeURIComponent(remoteId)}/${modern}`,
        });
      } catch (error) {
        /* Older n8n releases only expose activate/deactivate. A 404 on the
           modern path is a version difference, not a failure to report as one. */
        if (error.code !== "N8N_NOT_FOUND") throw error;
        result = await request(base, apiKey, {
          method: "POST",
          path: `/workflows/${encodeURIComponent(remoteId)}/${primary}`,
        });
      }
      return { active: operation.kind === "activate", workflow: workflowSummary(result.data), status: result.status };
    }
    case "execute": {
      /* Read the definition at the write boundary: a node could have been
         renamed between the approval request and the decision. */
      const definition = await request(base, apiKey, {
        path: `/workflows/${encodeURIComponent(remoteId)}`,
      });
      const plan = executionPlan(definition.data, input.destinationNode);
      let result;
      try {
        result = await request(base, apiKey, {
          method: "POST",
          path: `/workflows/${encodeURIComponent(remoteId)}/run`,
          body: {
            runData: runDataForTrigger(plan.trigger, input.payload || {}),
            destinationNode: { nodeName: plan.nodeName, mode: "inclusive" },
          },
          idempotencyKey: operation.id,
        });
      } catch (error) {
        const upstream = Number(error?.detail?.status || 0);
        const said = error?.detail?.n8nMessage ? ` n8n said: ${error.detail.n8nMessage}` : "";
        if (error.code === "N8N_TIMEOUT" || (error.code === "N8N_UNREACHABLE" && /reset/i.test(String(error.detail?.reason || "")))) {
          throw new N8nApiError(
            "N8N_RUN_UNCONFIRMED",
            "Avenoris did not get an answer from n8n. The run may have started; check n8n executions before you request another run.",
            504,
            { ...(error.detail || {}), mayHaveStarted: true, nodeName: plan.nodeName },
          );
        }
        if (upstream === 409) {
          throw new N8nApiError(
            "N8N_TRIGGER_EVENT_REQUIRED",
            `n8n refused the run (HTTP 409).${said} The trigger may need an external event, or another run conflicts with this request.`,
            409,
            { ...(error.detail || {}), nodeName: plan.nodeName },
          );
        }
        if (upstream === 404) {
          throw new N8nApiError(
            "N8N_RUN_NOT_FOUND",
            `n8n returned HTTP 404.${said} The workflow may have been removed, or this version has no run endpoint.`,
            404,
            { ...(error.detail || {}), nodeName: plan.nodeName },
          );
        }
        if (upstream === 405) {
          throw new N8nApiError(
            "N8N_RUN_UNSUPPORTED",
            `n8n returned HTTP 405.${said} This version does not support the public run API. Update n8n, or trigger the workflow through an authenticated webhook.`,
            409,
            { ...(error.detail || {}), nodeName: plan.nodeName },
          );
        }
        throw error;
      }
      const executionId = result.data?.executionId ? String(result.data.executionId) : "";
      if (!executionId) {
        throw new N8nApiError(
          "N8N_RUN_NOT_CONFIRMED",
          "n8n accepted the request but returned no execution id, so Avenoris cannot confirm the run.",
          502,
          { status: result.status },
        );
      }
      /* One fresh read, never a poll loop. A slow run stays "running" and the
         owner can refresh from the console. */
      const checkedAt = new Date().toISOString();
      const snapshot = await readExecutionSnapshot(base, apiKey, executionId).catch((error) => ({
        id: executionId,
        status: null,
        checkedAt,
        readError: String(error?.message || "The execution status could not be read.").slice(0, 300),
      }));
      const runResult = {
        started: true,
        executionId,
        destinationNode: plan.nodeName,
        trigger: plan.trigger,
        triggerDataProvided: plan.trigger?.start === "webhook",
        executionStatus: snapshot.status || null,
        execution: snapshot,
        checkedAt,
        status: result.status,
        note:
          plan.trigger?.start === "webhook"
            ? "n8n started a manual run from the input data supplied to the webhook trigger. No external webhook call was made. The status comes from a fresh read."
            : "n8n accepted the manual run. The status comes from a fresh read of the execution; it does not wait for the run to finish.",
      };
      /* The start succeeded, but a run that already failed is not a success.
         Keep the execution id and the real error on the failed operation. */
      const terminalFailure = ["error", "crashed", "canceled", "failed"].includes(
        String(runResult.executionStatus || "").toLowerCase(),
      );
      if (terminalFailure) {
        const failure = new N8nApiError(
          "N8N_EXECUTION_FAILED",
          `n8n started execution ${executionId}, but it ended with status "${runResult.executionStatus}"${
            snapshot?.error?.message ? `: ${snapshot.error.message}` : "."
          }`,
          409,
          {
            executionId,
            executionStatus: runResult.executionStatus,
            node: snapshot?.error?.node || null,
          },
        );
        failure.result = runResult;
        throw failure;
      }
      return runResult;
    }
    case "retry": {
      const result = await request(base, apiKey, {
        method: "POST",
        path: `/executions/${encodeURIComponent(remoteId)}/retry`,
        body: { loadWorkflow: input.loadWorkflow !== false },
        idempotencyKey: operation.id,
      });
      return { retried: true, response: result.data, status: result.status };
    }
    case "stop": {
      const result = await request(base, apiKey, {
        method: "POST",
        path: `/executions/${encodeURIComponent(remoteId)}/stop`,
      });
      return { stopped: true, response: result.data, status: result.status };
    }
    default:
      throw new N8nApiError("N8N_OPERATION_UNKNOWN", "Unknown n8n operation.", 400);
  }
}

export async function executeN8nOperation({
  platformStore,
  store,
  env,
  businessId,
  operationId,
  userId,
  now = new Date().toISOString(),
}) {
  const operation = await platformStore.getN8nOperation(businessId, operationId);
  if (!operation) {
    throw new N8nApiError("N8N_OPERATION_NOT_FOUND", "n8n operation not found.", 404);
  }
  if (operation.status === "completed") {
    return n8nOperationView(operation);
  }
  if (operation.status === "denied") {
    throw new N8nApiError("N8N_OPERATION_DENIED", "This n8n operation was rejected.", 409);
  }
  if (operation.status === "running") {
    throw new N8nApiError(
      "N8N_OPERATION_IN_PROGRESS",
      "This n8n operation is already running. It is not retried automatically.",
      409,
    );
  }
  if (operation.status === "failed") {
    throw new N8nApiError(
      "N8N_OPERATION_FAILED",
      "This n8n operation failed. Create a new request instead of retrying it silently.",
      409,
    );
  }
  const claimed = await platformStore.claimN8nOperation({
    businessId,
    id: operationId,
    now,
  });
  if (!claimed) {
    const current = await platformStore.getN8nOperation(businessId, operationId);
    if (current?.status === "completed") return n8nOperationView(current);
    if (current?.status === "denied") {
      throw new N8nApiError("N8N_OPERATION_DENIED", "This n8n operation was rejected.", 409);
    }
    throw new N8nApiError(
      "N8N_OPERATION_IN_PROGRESS",
      "This n8n operation is already running. It is not retried automatically.",
      409,
    );
  }
  try {
    const result = await dispatchOperation({ platformStore, env, businessId, operation });
    const finished = await platformStore.updateN8nOperation({
      businessId,
      id: operationId,
      status: "completed",
      result,
      error: null,
      finishedAt: now,
      now,
    });
    await platformStore.addIntegrationEvent({
      businessId,
      provider: "n8n",
      kind: `api.${operation.kind}`,
      detail: `${OPERATION_LABELS[operation.kind]} completed for ${operation.remote_id || "a new workflow"}.`,
      now,
    });
    await store.audit({
      actorUserId: userId,
      businessId,
      action: "n8n.operation_completed",
      targetType: "n8n_operation",
      targetId: operationId,
      metadata: { kind: operation.kind, remoteId: operation.remote_id },
      now,
    });
    return n8nOperationView(finished);
  } catch (error) {
    const finished = await platformStore.updateN8nOperation({
      businessId,
      id: operationId,
      status: "failed",
      ...(error?.result ? { result: error.result } : {}),
      error: operationErrorText(error),
      finishedAt: now,
      now,
    });
    await store.audit({
      actorUserId: userId,
      businessId,
      action: "n8n.operation_failed",
      targetType: "n8n_operation",
      targetId: operationId,
      metadata: { kind: operation.kind, code: error?.code || "N8N_OPERATION_FAILED" },
      now,
    });
    error.operation = n8nOperationView(finished);
    throw error;
  }
}

export async function denyN8nOperation({
  platformStore,
  store,
  businessId,
  operationId,
  userId,
  now = new Date().toISOString(),
}) {
  const operation = await platformStore.getN8nOperation(businessId, operationId);
  if (!operation) return null;
  if (operation.status !== "pending_approval") return n8nOperationView(operation);
  const finished = await platformStore.updateN8nOperation({
    businessId,
    id: operationId,
    status: "denied",
    error: "Rejected by an owner.",
    finishedAt: now,
    now,
  });
  await store.audit({
    actorUserId: userId,
    businessId,
    action: "n8n.operation_denied",
    targetType: "n8n_operation",
    targetId: operationId,
    metadata: { kind: operation.kind },
    now,
  });
  return n8nOperationView(finished);
}
