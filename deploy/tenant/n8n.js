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
const MAX_REDIRECTS = 3;
const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308]);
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
    key: "first-inquiry",
    name: "First inquiry reply",
    webhookPath: "avenoris-first-inquiry",
    description:
      "Takes an approved draft reply for a new inquiry. Sends nothing until the send node is connected and enabled, and refuses any payload without approval.",
    events: ["inquiry.received"],
  },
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
    source: "stored",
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

/* Turn the runtime's network failure into a short, honest reason the owner can
   act on. The old message hid the cause, which made a wrong key and a blocked
   port look identical. */
export function networkReason(error) {
  const code = String(error?.cause?.code || error?.cause?.errno || "").toUpperCase();
  const text = `${code} ${String(error?.cause?.message || error?.message || "")}`;
  if (code === "ENOTFOUND" || code === "EAI_AGAIN" || /getaddrinfo|dns/i.test(text)) {
    return "the hostname did not resolve";
  }
  if (code === "ECONNREFUSED") return "the host refused the connection";
  if (code === "ECONNRESET" || code === "UND_ERR_SOCKET" || /socket hang up|other side closed/i.test(text)) {
    return "the connection was reset";
  }
  if (/certificate|tls|ssl|self.signed/i.test(text)) return "the TLS certificate was rejected";
  if (code === "ETIMEDOUT" || /timed out|timeout/i.test(text)) return "the connection timed out";
  return code ? code.toLowerCase().replaceAll("_", " ") : "no network detail was reported";
}

/* An API key is a single opaque token. Paste often adds whitespace or an
   invisible character, and a non-ASCII byte makes the runtime reject the whole
   request as unreachable. Strip what is harmless and refuse the rest with a
   clear message. */
export function cleanN8nCredential(value) {
  const raw = typeof value === "string" ? value : "";
  /* Edge whitespace and invisible paste artefacts only. A secret may contain a
     space or a dot; changing its inside would silently break it. */
  const cleaned = raw.replace(/^[\s\u200b-\u200f\u2060\ufeff]+|[\s\u200b-\u200f\u2060\ufeff]+$/g, "");
  if (cleaned && !/^[\x21-\x7e]+$/.test(cleaned)) {
    throw new N8nError(
      "N8N_KEY_INVALID",
      "The API key contains characters that are not allowed. Paste it again without spaces.",
      400,
    );
  }
  return cleaned;
}

/* Same-origin redirects are followed manually so a 301 from a proxy does not
   look like an outage. A redirect to another host is refused: the request
   carries the API key and it must not travel to a different origin. */
async function request(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const { redirect: _ignored, ...init } = options;
  let current = url;
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const response = await fetch(current, {
        ...init,
        signal: controller.signal,
        redirect: "manual",
      });
      if (REDIRECT_STATUS.has(response.status)) {
        const method = String(init.method || "GET").toUpperCase();
        /* A 301/302/303 turns a POST into a GET. For a webhook trigger that
           would drop the payload, so refuse it and name the final URL. 307 and
           308 keep the method and body, so they can be followed. */
        if (method !== "GET" && method !== "HEAD" && response.status !== 307 && response.status !== 308) {
          throw new N8nError(
            "N8N_REDIRECT_REFUSED",
            `n8n answered HTTP ${response.status} with a redirect. Use the final HTTPS base URL.`,
            502,
          );
        }
        const location = response.headers.get("location");
        const target = location ? new URL(location, current) : null;
        if (!target) {
          throw new N8nError("N8N_REDIRECT_INVALID", "n8n redirected without a target.", 502);
        }
        if (target.origin !== new URL(current).origin) {
          throw new N8nError(
            "N8N_REDIRECT_REFUSED",
            `n8n redirected to another host (${target.origin}). Use the final HTTPS base URL.`,
            502,
            { redirectTo: target.origin },
          );
        }
        current = target.toString();
        continue;
      }
      const text = await response.text();
      let data = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = { raw: text.slice(0, 500) };
      }
      return { status: response.status, ok: response.ok, data };
    }
    throw new N8nError("N8N_REDIRECT_LOOP", "n8n redirected too many times.", 502);
  } catch (error) {
    if (error instanceof N8nError) throw error;
    if (error?.name === "AbortError") {
      throw new N8nError("N8N_TIMEOUT", "n8n did not respond in time.", 504);
    }
    const reason = networkReason(error);
    throw new N8nError(
      "N8N_UNREACHABLE",
      `n8n could not be reached (${reason}).`,
      502,
      { reason, code: String(error?.cause?.code || error?.name || "").slice(0, 60) },
    );
  } finally {
    clearTimeout(timer);
  }
}

/* A key the owner delivered through the deploy secrets instead of the panel.
   It is never returned to the browser. */
export function serverN8nCredentials(env) {
  const apiKey = cleanN8nCredential(env?.N8N_API_KEY || "");
  const baseUrl = typeof env?.N8N_BASE_URL === "string" ? env.N8N_BASE_URL.trim() : "";
  const businessId =
    typeof env?.N8N_SERVER_BUSINESS_ID === "string" ? env.N8N_SERVER_BUSINESS_ID.trim() : "";
  return { apiKey, baseUrl, businessId };
}

/* The deploy key is usable only for the single business named in
   N8N_SERVER_BUSINESS_ID and only against the configured N8N_BASE_URL. Any
   other business, or any custom base URL, must supply its own key. */
export function serverN8nKeyFor(env, businessId, baseUrl) {
  const server = serverN8nCredentials(env);
  if (!server.apiKey || !server.businessId || server.businessId !== businessId) return "";
  try {
    if (!server.baseUrl) return "";
    if (normalizeN8nBaseUrl(baseUrl) !== normalizeN8nBaseUrl(server.baseUrl)) return "";
  } catch {
    return "";
  }
  return server.apiKey;
}

/* A tiny, non-identifying summary for the public health route: whether any n8n
   connection is stored and whether one reports connected. No ids, no key. */
export async function n8nRuntimeStatus(env) {
  const server = serverN8nCredentials(env);
  if (!env?.DB || typeof env.DB.prepare !== "function") {
    return { checked: false, serverKey: Boolean(server.apiKey), connections: 0, connected: false };
  }
  let row = null;
  try {
    row = await env.DB
      .prepare(
        "SELECT COUNT(*) AS rows, SUM(CASE WHEN status = 'connected' THEN 1 ELSE 0 END) AS connected, MAX(last_checked_at) AS last FROM n8n_connections",
      )
      .first();
  } catch {
    row = null;
  }
  return {
    checked: true,
    serverKey: Boolean(server.apiKey),
    connections: Number(row?.rows || 0),
    connected: Number(row?.connected || 0) > 0,
    lastCheckedAt: row?.last || null,
  };
}

/* Keyless reachability probe. It proves the Worker can open a TLS connection
   to the host without sending any credential. */
export async function probeN8nHost({ env, baseUrl, timeoutMs = 8000 }) {
  let base = "";
  try {
    const server = serverN8nCredentials(env);
    base = normalizeN8nBaseUrl(baseUrl || server.baseUrl || "https://n8n.avenoris.tech");
  } catch (error) {
    return {
      reachable: false,
      ready: false,
      baseUrl: null,
      status: 0,
      cause: error?.message || "Invalid base URL.",
    };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = Date.now();
  try {
    const response = await fetch(`${base}/api/v1/workflows?limit=1`, {
      headers: { accept: "application/json" },
      signal: controller.signal,
      redirect: "manual",
    });
    await response.text().catch(() => "");
    const status = response.status;
    return {
      /* Reachable means the Worker got an HTTP answer. Ready means the answer
         came from the n8n API: a 2xx, or the 401/403 auth boundary. A 404 or a
         5xx means the host is up but the base URL or the instance is wrong. */
      reachable: true,
      ready: (status >= 200 && status < 300) || status === 401 || status === 403,
      baseUrl: base,
      status,
      ms: Date.now() - started,
      cause: null,
    };
  } catch (error) {
    return {
      reachable: false,
      ready: false,
      baseUrl: base,
      status: 0,
      ms: Date.now() - started,
      cause: error?.name === "AbortError" ? "the connection timed out" : networkReason(error),
    };
  } finally {
    clearTimeout(timer);
  }
}

export function connectionView(row, env) {
  return view(row, env);
}

export async function testN8nConnection({ env, baseUrl, apiKey }) {
  const url = `${baseUrl}/api/v1/workflows?limit=1`;
  let result;
  try {
    result = await request(url, {
      headers: { "X-N8N-API-KEY": apiKey, accept: "application/json" },
    });
  } catch (error) {
    /* A network failure is a health result, not a reason to throw away the key
       the owner just pasted. The save stores the credential and reports why the
       check failed; a later test can succeed without retyping. */
    if (error instanceof N8nError) {
      return {
        verified: false,
        checkedAt: new Date().toISOString(),
        status: 0,
        note: error.message,
        cause: error.detail || null,
      };
    }
    throw error;
  }
  if (result.ok) {
    return {
      verified: true,
      checkedAt: new Date().toISOString(),
      status: result.status,
      note: "n8n answered the workflow API.",
      /* n8n 2.x does not return a total count on this endpoint. A page size is
         not a workflow count, so an unknown total stays null. */
      workflowCount: typeof result.data?.count === "number" ? result.data.count : null,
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
  /* A typed key always wins. The deploy key is a fallback only for the one
     business and base URL bound in N8N_SERVER_BUSINESS_ID. */
  const server = serverN8nCredentials(env);
  const normalized = normalizeN8nBaseUrl(String(baseUrl || "").trim() || server.baseUrl);
  const cleanKey = cleanN8nCredential(apiKey) || serverN8nKeyFor(env, businessId, normalized);
  if (cleanKey.length > 512) {
    throw new N8nError("N8N_KEY_INVALID", "The API key is too long.", 400);
  }
  const suppliedSecret = cleanN8nCredential(webhookSecret);
  if (suppliedSecret.length > 512) {
    throw new N8nError("N8N_SECRET_INVALID", "The webhook secret is too long.", 400);
  }
  const existing = await platformStore.getN8nConnection(businessId).catch(() => null);
  const sameHost = Boolean(existing?.base_url && existing.base_url === normalized);
  /* Never rotate the webhook secret or discard the API key on a plain update.
     A base URL change must not carry the old host's key or webhook secret to
     the new host; a new key and secret are required for the new connection. */
  const secret = suppliedSecret || base64url(crypto.getRandomValues(new Uint8Array(32)));
  let keyForCheck = cleanKey;
  if (!keyForCheck && sameHost && existing?.api_key_enc) {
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
    : sameHost
      ? existing?.api_key_enc || null
      : "";
  const secretEnc = suppliedSecret
    ? await sealJson(env, { webhookSecret: secret })
    : sameHost
      ? existing?.webhook_secret_enc || (await sealJson(env, { webhookSecret: secret }))
      : await sealJson(env, { webhookSecret: secret });
  const webhookSecretIssued = !suppliedSecret && (!sameHost || !existing?.webhook_secret_enc);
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
  userId = null,
  now = new Date().toISOString(),
}) {
  const row = await platformStore.getN8nConnection(businessId);
  /* The bound server key is adopted here for its one business, so the first
     Test click can finish that connection without retyping. */
  if (!row) {
    const server = serverN8nCredentials(env);
    const serverKey = serverN8nKeyFor(env, businessId, server.baseUrl);
    if (!server.baseUrl || !serverKey) {
      throw new N8nError("N8N_NOT_CONNECTED", "No n8n connection is configured.", 404);
    }
    const adopted = await saveN8nConnection({
      platformStore,
      env,
      businessId,
      userId,
      baseUrl: server.baseUrl,
      apiKey: serverKey,
      now,
    });
    return {
      connection: adopted.connection,
      health: adopted.connection.health,
      adopted: true,
      webhookSecret: adopted.webhookSecret,
    };
  }
  const storedKey = row.api_key_enc ? (await openJson(env, row.api_key_enc)).apiKey : "";
  const serverKey = serverN8nKeyFor(env, businessId, row.base_url);
  if (!serverKey && !storedKey) {
    throw new N8nError("N8N_KEY_MISSING", "No API key is stored for this connection.", 409);
  }
  /* A rotated deploy key applies only to its bound business and base URL. */
  if (serverKey) {
    const saved = await saveN8nConnection({
      platformStore,
      env,
      businessId,
      userId,
      baseUrl: row.base_url,
      apiKey: serverKey,
      now,
    });
    return {
      connection: saved.connection,
      health: saved.connection.health,
      rotated: true,
      webhookSecret: saved.webhookSecret,
    };
  }
  const apiKey = storedKey;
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
  const server = serverN8nCredentials(env);
  const storedKey = row?.api_key_enc ? (await openJson(env, row.api_key_enc)).apiKey : "";
  const baseUrl = row?.base_url || "";
  const serverKey = serverN8nKeyFor(env, businessId, baseUrl || server.baseUrl);
  const effectiveBase = baseUrl || (serverKey ? server.baseUrl : "");
  const apiKey = storedKey || serverKey;
  if (!apiKey || !effectiveBase) {
    throw new N8nError(
      "N8N_NOT_CONNECTED",
      "Connect n8n with an API key before listing remote workflows.",
      409,
    );
  }
  const result = await request(`${effectiveBase}/api/v1/workflows?limit=100`, {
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
    remoteApiAvailable: true,
    remoteApiNote:
      "Remote workflow execution is available only through the approval-gated n8n API operations. The signed webhook path does not run arbitrary workflows.",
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
