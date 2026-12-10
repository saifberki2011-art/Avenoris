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
import { N8nError, networkReason, serverN8nCredentials } from "./n8n.js";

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
  /* A stored key wins. The deploy secret is the fallback for an owner who put
     the key in the secrets folder instead of the panel. */
  const stored = row?.api_key_enc ? await openJson(env, row.api_key_enc).catch(() => null) : null;
  const server = serverN8nCredentials(env);
  /* The deploy secret is the latest deliberate change, so it wins over an
     older encrypted row. A key typed in the panel is stored by saveN8nConnection
     before any API read, so it is already the newest. */
  const apiKey = server.apiKey || stored?.apiKey;
  const baseUrl = row?.base_url || server.baseUrl;
  if (!baseUrl) {
    throw new N8nApiError("N8N_NOT_CONNECTED", "No n8n connection is configured.", 409);
  }
  if (!apiKey) {
    throw new N8nApiError(
      "N8N_KEY_MISSING",
      "No n8n API key is available. Save one in the panel or add N8N_API_KEY.",
      409,
    );
  }
  return { row, apiKey, base: cleanBase(baseUrl) };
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
      workflowCount: Number.isFinite(count) ? count : Array.isArray(result.data?.data) ? result.data.data.length : null,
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
      summary: `${label}${cleaned.name ? `: ${cleaned.name}` : ""}`,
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
    return {
      destinationNode: typeof body.destinationNode === "string" ? body.destinationNode.trim().slice(0, 200) : "",
      note: "n8n starts a manual execution of the saved workflow version. It does not wait for completion.",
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
      const body = {};
      if (input.destinationNode) body.destinationNode = input.destinationNode;
      const result = await request(base, apiKey, {
        method: "POST",
        path: `/workflows/${encodeURIComponent(remoteId)}/run`,
        body,
        idempotencyKey: operation.id,
      });
      return {
        started: true,
        executionId: result.data?.executionId ? String(result.data.executionId) : null,
        response: result.data,
        status: result.status,
        note: "n8n accepted the manual run. It does not wait for the execution to finish.",
      };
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
      error: String(error?.message || "The n8n operation failed.").slice(0, 300),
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
