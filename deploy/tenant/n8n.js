/* n8n integration layer.

   Everything n8n-specific is isolated here: connection settings, encrypted API
   key and webhook secret, remote workflow listing, local workflow mapping,
   durable triggering, signed webhook receipt and execution history.

   A workflow id is tenant data. No n8n workflow id appears in application code.
   Nothing in this module claims a workflow ran without an HTTP result from the
   configured n8n instance. */

import { TenantError } from "./auth.js";
import { openJson, sealJson, encryptionConfigured } from "./crypto.js";
import { assertPublicHttpsUrl } from "./net.js";

const TIMEOUT_MS = 15000;
const CLOCK_SKEW_MS = 5 * 60 * 1000;
const encoder = new TextEncoder();

export class N8nError extends Error {
  constructor(code, message, status = 400, detail = null) {
    super(message);
    this.name = "N8nError";
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
}

export const N8N_TEMPLATES = Object.freeze([
  {
    key: "email-automation",
    name: "Email automation",
    webhookPath: "avenoris-email-automation",
    description:
      "Receives a webhook from Avenoris and hands the message to an email node. The owner connects the mailbox inside n8n.",
    events: ["contact.created", "task.completed"],
  },
  {
    key: "calendar-appointment",
    name: "Calendar appointment",
    webhookPath: "avenoris-calendar-appointment",
    description:
      "Takes an approved appointment request and creates the event in the owner's calendar provider.",
    events: ["appointment.requested"],
  },
  {
    key: "whatsapp-followup",
    name: "WhatsApp follow-up",
    webhookPath: "avenoris-whatsapp-followup",
    description:
      "Sends an approved WhatsApp template message and returns the delivery id to Avenoris.",
    events: ["followup.due"],
  },
  {
    key: "crm-update",
    name: "CRM update",
    webhookPath: "avenoris-crm-update",
    description:
      "Upserts a contact or deal in the owner's CRM. The CRM credential stays inside n8n.",
    events: ["contact.updated"],
  },
  {
    key: "customer-support",
    name: "Customer support triage",
    webhookPath: "avenoris-support-triage",
    description:
      "Classifies an incoming support message and routes refund requests to a human queue.",
    events: ["support.message"],
  },
  {
    key: "business-admin",
    name: "Business administration",
    webhookPath: "avenoris-business-admin",
    description:
      "Writes an approved invoice or expense event to the owner's bookkeeping workflow.",
    events: ["invoice.approved"],
  },
]);

export function n8nTemplateList() {
  return N8N_TEMPLATES.map((template) => ({ ...template }));
}

export function normalizeN8nBaseUrl(value) {
  let url;
  try {
    url = assertPublicHttpsUrl(value, {
      code: "N8N_URL_INVALID",
      message: "A valid HTTPS n8n base URL is required.",
    });
  } catch (error) {
    throw new N8nError("N8N_URL_INVALID", error.message, 400);
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}

function view(row, env) {
  if (!row) return null;
  return {
    id: row.id,
    baseUrl: row.base_url,
    status: row.status,
    lastCheckedAt: row.last_checked_at,
    health: parseJson(row.health_json, {}),
    hasApiKey: Boolean(row.api_key_enc),
    hasWebhookSecret: Boolean(row.webhook_secret_enc),
    webhookUrl: `${String(env?.APP_ORIGIN || "").replace(/\/+$/, "")}/api/webhooks/n8n/${row.id}`,
    updatedAt: row.updated_at,
  };
}

function parseJson(value, fallback) {
  try {
    return JSON.parse(value ?? "");
  } catch {
    return fallback;
  }
}

function base64url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function hmacHex(secret, value) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, encoder.encode(value)),
  );
  return [...signature].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function signN8nPayload(secret, timestamp, body) {
  return hmacHex(secret, `${timestamp}.${body}`);
}

async function sha256Hex(value) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
  return [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqual(left, right) {
  const a = encoder.encode(String(left || ""));
  const b = encoder.encode(String(right || ""));
  let difference = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    difference |= (a[index % Math.max(a.length, 1)] ?? 0) ^ (b[index % Math.max(b.length, 1)] ?? 0);
  }
  return difference === 0;
}

async function request(url, options) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal, redirect: "error" });
    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { raw: text.slice(0, 500) };
    }
    return { status: response.status, ok: response.ok, data };
  } catch (error) {
    if (error?.name === "AbortError") {
      throw new N8nError("N8N_TIMEOUT", "n8n did not respond in time.", 504);
    }
    throw new N8nError("N8N_UNREACHABLE", "n8n could not be reached.", 502);
  } finally {
    clearTimeout(timer);
  }
}

export function connectionView(row, env) {
  return view(row, env);
}

export async function testN8nConnection({ env, baseUrl, apiKey }) {
  const url = `${baseUrl}/api/v1/workflows?limit=1`;
  const result = await request(url, {
    headers: { "X-N8N-API-KEY": apiKey, accept: "application/json" },
  });
  if (result.ok) {
    return {
      verified: true,
      checkedAt: new Date().toISOString(),
      status: result.status,
      note: "n8n answered the workflow API.",
      workflowCount:
        typeof result.data?.count === "number" ? result.data.count : Array.isArray(result.data?.data) ? result.data.data.length : null,
    };
  }
  if (result.status === 401 || result.status === 403) {
    return {
      verified: false,
      checkedAt: new Date().toISOString(),
      status: result.status,
      note: "n8n rejected the API key.",
    };
  }
  return {
    verified: false,
    checkedAt: new Date().toISOString(),
    status: result.status,
    note: `n8n answered HTTP ${result.status}.`,
  };
}

export async function saveN8nConnection({
  platformStore,
  env,
  businessId,
  userId,
  baseUrl,
  apiKey,
  webhookSecret,
  now = new Date().toISOString(),
}) {
  if (!encryptionConfigured(env)) {
    throw new N8nError(
      "ENCRYPTION_KEY_MISSING",
      "Add INTEGRATION_ENCRYPTION_KEY before storing n8n credentials.",
      503,
    );
  }
  const normalized = normalizeN8nBaseUrl(baseUrl);
  if (typeof apiKey === "string" && apiKey.trim().length > 512) {
    throw new N8nError("N8N_KEY_INVALID", "The API key is too long.", 400);
  }
  if (typeof webhookSecret === "string" && webhookSecret.trim().length > 512) {
    throw new N8nError("N8N_SECRET_INVALID", "The webhook secret is too long.", 400);
  }
  const existing = await platformStore.getN8nConnection(businessId).catch(() => null);
  const cleanKey = typeof apiKey === "string" ? apiKey.trim() : "";
  const suppliedSecret =
    typeof webhookSecret === "string" && webhookSecret.trim() ? webhookSecret.trim() : "";
  /* Never rotate the webhook secret or discard the API key on a plain update.
     The secret is generated once, when the connection is first created. */
  const secret = suppliedSecret || base64url(crypto.getRandomValues(new Uint8Array(32)));
  let keyForCheck = cleanKey;
  if (!keyForCheck && existing?.api_key_enc) {
    keyForCheck = (await openJson(env, existing.api_key_enc)).apiKey || "";
  }
  const health = keyForCheck
    ? await testN8nConnection({ env, baseUrl: normalized, apiKey: keyForCheck })
    : {
        verified: false,
        checkedAt: now,
        note: "No API key supplied. Webhook delivery can be configured, but the connection is unverified.",
      };
  const credentialEnc = cleanKey
    ? await sealJson(env, { apiKey: cleanKey })
    : existing?.api_key_enc || null;
  const secretEnc = suppliedSecret
    ? await sealJson(env, { webhookSecret: secret })
    : existing?.webhook_secret_enc || (await sealJson(env, { webhookSecret: secret }));
  const webhookSecretIssued = !existing?.webhook_secret_enc && !suppliedSecret;
  const row = await platformStore.upsertN8nConnection({
    id: crypto.randomUUID(),
    businessId,
    baseUrl: normalized,
    apiKeyEnc: credentialEnc,
    webhookSecretEnc: secretEnc,
    status: health.verified ? "connected" : keyForCheck ? "error" : "pending",
    health,
    lastCheckedAt: health.checkedAt,
    userId,
    now,
  });
  await platformStore.addIntegrationEvent({
    businessId,
    provider: "n8n",
    kind: health.verified ? "connected" : "configured_unverified",
    detail: health.note,
    now,
  });
  /* The signing secret is shown once, at creation, so the owner can configure
     the receiving n8n workflow. It is never returned again. */
  return {
    connection: view(row, env),
    webhookSecretIssued,
    webhookSecret: webhookSecretIssued ? secret : null,
  };
}

export async function recheckN8nConnection({
  platformStore,
  env,
  businessId,
  now = new Date().toISOString(),
}) {
  const row = await platformStore.getN8nConnection(businessId);
  if (!row) {
    throw new N8nError("N8N_NOT_CONNECTED", "No n8n connection is configured.", 404);
  }
  if (!row.api_key_enc) {
    throw new N8nError("N8N_KEY_MISSING", "No API key is stored for this connection.", 409);
  }
  const { apiKey } = await openJson(env, row.api_key_enc);
  const health = await testN8nConnection({ env, baseUrl: row.base_url, apiKey });
  await platformStore.updateN8nConnection({
    businessId,
    status: health.verified ? "connected" : "error",
    health,
    lastCheckedAt: health.checkedAt,
    now,
  });
  return { connection: view(await platformStore.getN8nConnection(businessId), env), health };
}

export async function disconnectN8n({
  platformStore,
  businessId,
  now = new Date().toISOString(),
}) {
  await platformStore.deleteN8nConnection(businessId);
  await platformStore.addIntegrationEvent({
    businessId,
    provider: "n8n",
    kind: "disconnected",
    detail: "n8n credentials deleted; workflow mappings kept without remote ids.",
    now,
  });
  return { status: "not_connected" };
}

export async function listN8nRemoteWorkflows({ platformStore, env, businessId }) {
  const row = await platformStore.getN8nConnection(businessId);
  if (!row?.api_key_enc) {
    throw new N8nError(
      "N8N_NOT_CONNECTED",
      "Connect n8n with an API key before listing remote workflows.",
      409,
    );
  }
  const { apiKey } = await openJson(env, row.api_key_enc);
  const result = await request(`${row.base_url}/api/v1/workflows?limit=100`, {
    headers: { "X-N8N-API-KEY": apiKey, accept: "application/json" },
  });
  if (!result.ok) {
    throw new N8nError(
      "N8N_LIST_FAILED",
      `n8n returned HTTP ${result.status} while listing workflows.`,
      502,
    );
  }
  const workflows = Array.isArray(result.data?.data) ? result.data.data : [];
  return workflows.map((workflow) => ({
    id: workflow.id,
    name: workflow.name,
    active: Boolean(workflow.active),
    updatedAt: workflow.updatedAt || null,
  }));
}

export function workflowView(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    templateKey: row.template_key,
    remoteId: row.remote_id,
    webhookPath: row.webhook_path,
    mode: row.mode,
    active: Boolean(row.active),
    config: parseJson(row.config_json, {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function registerN8nWorkflow({
  platformStore,
  businessId,
  userId,
  name,
  templateKey,
  remoteId,
  webhookPath,
  mode,
  active,
  config,
  now = new Date().toISOString(),
}) {
  const cleanName = String(name || "").trim().slice(0, 120);
  if (!cleanName) {
    throw new N8nError("N8N_WORKFLOW_NAME_REQUIRED", "A workflow name is required.", 400);
  }
  if (!N8N_TEMPLATES.some((template) => template.key === templateKey)) {
    throw new N8nError(
      "N8N_TEMPLATE_UNKNOWN",
      "Register a workflow from one of the prepared templates.",
      400,
    );
  }
  /* n8n's public run endpoint only exists on recent releases, needs the
     workflow:execute scope and runs up to a named destination node. A signed
     webhook trigger is the supported, portable path; do not pretend otherwise. */
  if (mode === "api") {
    throw new N8nError(
      "N8N_API_MODE_UNAVAILABLE",
      "API-run mode is not supported. Import the template with a Webhook trigger and register it in webhook mode.",
      400,
    );
  }
  const cleanMode = "webhook";
  const cleanRemote = typeof remoteId === "string" ? remoteId.trim().slice(0, 120) : "";
  const cleanPath = typeof webhookPath === "string"
    ? webhookPath.trim().replace(/^\/+/, "").slice(0, 200)
    : "";
  if (cleanMode === "webhook" && !cleanPath) {
    throw new N8nError(
      "N8N_WEBHOOK_PATH_REQUIRED",
      "A webhook path is required for webhook mode.",
      400,
    );
  }
  const row = await platformStore.createN8nWorkflow({
    id: crypto.randomUUID(),
    businessId,
    name: cleanName,
    templateKey,
    remoteId: cleanRemote || null,
    webhookPath: cleanPath || null,
    mode: cleanMode,
    active: active !== false,
    config,
    userId,
    now,
  });
  return workflowView(row);
}

export async function updateN8nWorkflow({ platformStore, businessId, workflowId, updates, now }) {
  const current = await platformStore.getN8nWorkflow(businessId, workflowId);
  if (!current) throw new N8nError("N8N_WORKFLOW_NOT_FOUND", "Workflow not found.", 404);
  if (updates.mode === "api") {
    throw new N8nError(
      "N8N_API_MODE_UNAVAILABLE",
      "API-run mode is not supported. Re-register the workflow with a webhook trigger.",
      400,
    );
  }
  const row = await platformStore.updateN8nWorkflow({
    businessId,
    id: workflowId,
    name: updates.name === undefined ? undefined : String(updates.name).trim().slice(0, 120),
    remoteId: updates.remoteId === undefined ? undefined : String(updates.remoteId).trim().slice(0, 120),
    webhookPath:
      updates.webhookPath === undefined
        ? undefined
        : String(updates.webhookPath).trim().replace(/^\/+/, "").slice(0, 200),
    mode: updates.mode === "api" ? undefined : updates.mode === "webhook" ? "webhook" : undefined,
    active: updates.active === undefined ? undefined : Boolean(updates.active),
    config: updates.config,
    now,
  });
  return workflowView(row);
}

export async function listN8nWorkflows({ platformStore, businessId }) {
  const rows = await platformStore.listN8nWorkflows(businessId);
  return rows.map(workflowView);
}

export function executionView(row) {
  if (!row) return null;
  return {
    id: row.id,
    workflowId: row.workflow_id,
    remoteExecutionId: row.remote_execution_id,
    status: row.status,
    trigger: row.trigger,
    request: parseJson(row.request_json, {}),
    result: parseJson(row.result_json, {}),
    error: row.error,
    attempts: row.attempts,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    finishedAt: row.finished_at,
  };
}

export async function listN8nExecutions({ platformStore, businessId, limit = 25 }) {
  const rows = await platformStore.listN8nExecutions(businessId, limit);
  return rows.map(executionView);
}

export async function queueN8nTrigger({
  platformStore,
  env,
  businessId,
  userId,
  workflowId,
  payload,
  trigger = "manual",
  now = new Date().toISOString(),
}) {
  const row = await platformStore.getN8nWorkflow(businessId, workflowId);
  if (!row) throw new N8nError("N8N_WORKFLOW_NOT_FOUND", "Workflow not found.", 404);
  if (!row.active) throw new N8nError("N8N_WORKFLOW_INACTIVE", "This workflow is paused.", 409);
  const connection = await platformStore.getN8nConnection(businessId);
  if (!connection) {
    throw new N8nError("N8N_NOT_CONNECTED", "Connect n8n before triggering a workflow.", 409);
  }
  const execution = await platformStore.createN8nExecution({
    id: crypto.randomUUID(),
    businessId,
    workflowId,
    trigger,
    request: { payload: payload || {}, userId },
    now,
  });
  await platformStore.enqueueJob({
    id: crypto.randomUUID(),
    businessId,
    kind: "n8n.trigger",
    payload: { executionId: execution.id },
    runAt: now,
    /* At-most-once delivery. A timeout is ambiguous: n8n may already have sent
       the email or created the event. Retrying automatically could duplicate a
       real business action, so the operator retries deliberately instead. */
    maxAttempts: 1,
    now,
  });
  return executionView(execution);
}

export async function executeN8nTrigger({
  platformStore,
  env,
  executionId,
  now = new Date().toISOString(),
}) {
  const execution = await platformStore.first(
    "SELECT * FROM n8n_executions WHERE id = ? LIMIT 1",
    executionId,
  );
  if (!execution) throw new N8nError("N8N_EXECUTION_NOT_FOUND", "Execution not found.", 404);
  if (execution.status === "completed") return executionView(execution);
  const businessId = execution.business_id;
  const workflow = await platformStore.getN8nWorkflow(businessId, execution.workflow_id);
  if (!workflow) throw new N8nError("N8N_WORKFLOW_NOT_FOUND", "Workflow not found.", 404);
  const connection = await platformStore.getN8nConnection(businessId);
  if (!connection) throw new N8nError("N8N_NOT_CONNECTED", "n8n is not connected.", 409);
  const attempts = Number(execution.attempts || 0) + 1;
  await platformStore.updateN8nExecution({
    businessId,
    id: execution.id,
    status: "running",
    attempts,
    now,
  });
  const requestData = parseJson(execution.request_json, {});
  const body = JSON.stringify({
    source: "avenoris",
    executionId: execution.id,
    workflow: workflow.name,
    templateKey: workflow.template_key,
    payload: requestData.payload || {},
    tenant: businessId,
    timestamp: now,
  });
  let result;
  try {
    if (workflow.mode !== "webhook") {
      throw new N8nError(
        "N8N_API_MODE_UNAVAILABLE",
        "This workflow was registered for API mode, which is no longer supported. Re-register it with a webhook trigger.",
        409,
      );
    }
    {
      const url = `${connection.base_url}/webhook/${String(workflow.webhook_path || "").replace(/^\/+/, "")}`;
      const secret = connection.webhook_secret_enc
        ? (await openJson(env, connection.webhook_secret_enc)).webhookSecret
        : "";
      if (!secret) {
        throw new N8nError(
          "N8N_SECRET_MISSING",
          "This n8n connection has no webhook secret. Update the connection to issue one before triggering workflows.",
          409,
        );
      }
      const headers = {
        "content-type": "application/json",
        "x-avenoris-execution": execution.id,
        /* The templates use n8n Header Auth with this header, so n8n rejects
           an unauthenticated request before any workflow node runs. The HMAC
           below additionally authenticates callbacks in the other direction. */
        "x-avenoris-token": secret,
      };
      headers["x-avenoris-timestamp"] = String(Date.now());
      headers["x-avenoris-signature"] = await signN8nPayload(
        secret,
        headers["x-avenoris-timestamp"],
        body,
      );
      result = await request(url, { method: "POST", headers, body });
    }
  } catch (error) {
    const message = String(error?.message || "n8n trigger failed.").slice(0, 300);
    await platformStore.updateN8nExecution({
      businessId,
      id: execution.id,
      status: "failed",
      error: message,
      attempts,
      finishedAt: now,
      now,
    });
    throw error;
  }
  if (!result.ok) {
    const message = `n8n returned HTTP ${result.status}.`;
    await platformStore.updateN8nExecution({
      businessId,
      id: execution.id,
      status: "failed",
      error: message,
      attempts,
      finishedAt: now,
      now,
    });
    throw new N8nError("N8N_TRIGGER_REJECTED", message, 502, { status: result.status });
  }
  const remoteId =
    result.data?.executionId ||
    result.data?.id ||
    result.data?.execution?.id ||
    execution.id;
  const updated = await platformStore.updateN8nExecution({
    businessId,
    id: execution.id,
    status: "completed",
    remoteExecutionId: String(remoteId),
    result: { response: result.data, status: result.status },
    attempts,
    finishedAt: now,
    now,
  });
  await platformStore.addIntegrationEvent({
    businessId,
    provider: "n8n",
    kind: "workflow.triggered",
    detail: `${workflow.name} accepted by n8n (HTTP ${result.status}).`,
    now,
  });
  return executionView(updated);
}

export async function receiveN8nWebhook({
  platformStore,
  env,
  connectionId,
  rawBody,
  headers,
  now = new Date().toISOString(),
}) {
  const connection = await platformStore.first(
    "SELECT * FROM n8n_connections WHERE id = ? LIMIT 1",
    connectionId,
  );
  if (!connection) {
    throw new N8nError("N8N_CONNECTION_UNKNOWN", "Unknown webhook connection.", 404);
  }
  if (!connection.webhook_secret_enc) {
    throw new N8nError("N8N_SECRET_MISSING", "This connection has no webhook secret.", 409);
  }
  const { webhookSecret } = await openJson(env, connection.webhook_secret_enc);
  const timestamp = headers.get("x-avenoris-timestamp") || "";
  const signature = headers.get("x-avenoris-signature") || "";
  const eventHeader = headers.get("x-avenoris-event") || "";
  if (!timestamp || !signature) {
    throw new N8nError("N8N_SIGNATURE_REQUIRED", "A signed webhook is required.", 401);
  }
  const timestampMs = Number(timestamp);
  if (!Number.isFinite(timestampMs) || Math.abs(Date.now() - timestampMs) > CLOCK_SKEW_MS) {
    throw new N8nError("N8N_TIMESTAMP_INVALID", "The webhook timestamp is outside the allowed window.", 401);
  }
  const expected = await signN8nPayload(webhookSecret, timestamp, rawBody);
  if (!timingSafeEqual(expected, signature)) {
    throw new N8nError("N8N_SIGNATURE_INVALID", "The webhook signature is invalid.", 401);
  }
  let payload;
  try {
    payload = JSON.parse(rawBody || "{}");
  } catch {
    throw new N8nError("N8N_PAYLOAD_INVALID", "The webhook body is not valid JSON.", 400);
  }
  /* Prefer a stable id. A retry with a new timestamp but the same body must
     still deduplicate, so the fallback is a body digest, not the timestamp. */
  const eventId = String(
    payload.eventId || payload.executionId || payload.id || (await sha256Hex(rawBody)),
  ).slice(0, 200);
  const fresh = await platformStore.recordWebhookEvent({
    businessId: connection.business_id,
    provider: "n8n",
    eventId,
    payload,
    now,
  });
  if (!fresh) {
    return { ok: true, duplicate: true, eventId };
  }
  const remoteExecution = payload.executionId || payload["execution.id"] || payload.id;
  let matched = null;
  if (remoteExecution) {
    matched = await platformStore.first(
      "SELECT id FROM n8n_executions WHERE business_id = ? AND (remote_execution_id = ? OR id = ?) LIMIT 1",
      connection.business_id,
      String(remoteExecution),
      String(remoteExecution),
    );
  }
  if (matched) {
    const status = /error|fail/i.test(String(payload.status || payload.event || ""))
      ? "failed"
      : "completed";
    await platformStore.updateN8nExecution({
      businessId: connection.business_id,
      id: matched.id,
      status,
      result: payload,
      error: status === "failed" ? String(payload.error || payload.message || "n8n reported a failure.").slice(0, 300) : null,
      finishedAt: now,
      now,
    });
  }
  await platformStore.addIntegrationEvent({
    businessId: connection.business_id,
    provider: "n8n",
    kind: eventHeader ? `webhook.${eventHeader.slice(0, 40)}` : "webhook.received",
    detail: `Signed webhook ${eventId} accepted${matched ? "; execution updated" : ""}.`,
    now,
  });
  return { ok: true, duplicate: false, eventId, matchedExecution: matched?.id || null };
}

export async function n8nDiagnostics({ platformStore, env, businessId }) {
  const [connection, workflows, executions, jobs] = await Promise.all([
    platformStore.getN8nConnection(businessId).catch(() => null),
    platformStore
      .all(
        `SELECT id, name, template_key, remote_id, webhook_path, mode, active, created_at, updated_at
           FROM n8n_workflows WHERE business_id = ? ORDER BY created_at DESC`,
        businessId,
      )
      .catch(() => []),
    platformStore
      .all(
        `SELECT e.id, w.template_key AS workflow_key, e.status, e.trigger, e.error,
                e.created_at, e.finished_at
           FROM n8n_executions e
           LEFT JOIN n8n_workflows w ON w.id = e.workflow_id
          WHERE e.business_id = ? ORDER BY e.created_at DESC LIMIT 5`,
        businessId,
      )
      .catch(() => []),
    platformStore
      .all(
        "SELECT status, COUNT(*) AS count FROM background_jobs WHERE business_id = ? AND kind = 'n8n.trigger' GROUP BY status",
        businessId,
      )
      .catch(() => []),
  ]);
  const mapped = new Map(
    workflows.filter((row) => row.template_key).map((row) => [row.template_key, row]),
  );
  return {
    live: connection?.status === "connected",
    mode: "webhook",
    apiRunAvailable: false,
    apiRunNote:
      "Avenoris triggers n8n through signed webhooks. Running arbitrary workflows by n8n API is intentionally unavailable.",
    connection: connection ? view(connection, env) : null,
    webhookReady: Boolean(connection?.webhook_secret_enc),
    signing: {
      header: "x-avenoris-signature",
      format: "<hex hmac of timestamp.body>",
      replayWindowSeconds: 300,
      duplicateProtection: true,
    },
    delivery: {
      authentication: "headerAuth",
      header: "x-avenoris-token",
      attemptPolicy: "at-most-once",
      note: "Import each template, then create an n8n Header Auth credential named x-avenoris-token whose value is this connection's webhook secret. A trigger timeout is not retried automatically because n8n may already have acted.",
    },
    templates: N8N_TEMPLATES.map((template) => ({
      ...template,
      mapped: mapped.has(template.key),
      workflow: mapped.get(template.key) || null,
    })),
    workflows: workflows.length,
    executions,
    jobCounts: Object.fromEntries(jobs.map((row) => [row.status, Number(row.count || 0)])),
    checkedAt: new Date().toISOString(),
  };
}

export { TenantError as N8nTenantError };
