/* Composio integration layer.

   Composio stores the customer's provider tokens. Avenoris stores only the
   connected-account id, the tenant that owns it and non-secret status. The
   project API key comes from the Worker secret COMPOSIO_API_KEY and is never
   returned to a browser. Every lookup starts with a business id that came from
   a verified session, a hashed customer link or a hashed tenant service token.

   Only read-only tools in the allowlist below can run. There is no generic
   proxy endpoint and no arbitrary tool slug accepted from a caller. */

import { randomToken, sha256 } from "./auth.js";
import { encryptionConfigured } from "./crypto.js";

const API_VERSION = "v3.1";
const DEFAULT_BASE_URL = "https://backend.composio.dev/api/v3.1";
const TIMEOUT_MS = 20_000;
const LINK_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const STATE_TTL_MS = 15 * 60 * 1000;
const USAGE_CACHE_MS = 5 * 60 * 1000;
const MAX_RESULT_CHARS = 20_000;
const MAX_ARGUMENT_CHARS = 8_000;
const DEFAULT_TENANT_TOOL_LIMIT = 500;
const DEFAULT_TENANT_FAILURE_LIMIT = 50;
const DEFAULT_PROJECT_TOOL_LIMIT = 5_000;

/* Official Free plan, checked 12 December 2026. One shared tool-call pool;
   there is no separate managed-app allowance on the current Free page. */
export const COMPOSIO_FREE_LIMITS = Object.freeze({
  toolCallsPerMonth: 10_000,
  managedAppToolCallsPerMonth: 10_000,
  triggerEventsPerMonth: 0,
  managedAppTriggerEventsPerMonth: 0,
  connectedAccountsPerApp: 10,
  teamMembers: 3,
});

export const COMPOSIO_APPS = Object.freeze([
  {
    toolkit: "gmail",
    name: "Gmail",
    category: "Email",
    mark: "GM",
    description: "Read the mailbox connected by the customer. No send scope is requested.",
    scopes: [
      "https://www.googleapis.com/auth/gmail.readonly",
      "https://www.googleapis.com/auth/userinfo.email",
    ],
    testTool: "GMAIL_GET_PROFILE",
    testArguments: {},
    readTools: ["GMAIL_GET_PROFILE", "GMAIL_FETCH_EMAILS"],
    optional: false,
    google: true,
    note: "Google OAuth stays optional. The customer can finish onboarding without it.",
  },
  {
    toolkit: "googlecalendar",
    name: "Google Calendar",
    category: "Calendar",
    mark: "GC",
    description: "Read calendars and events for scheduling proposals.",
    scopes: [
      "https://www.googleapis.com/auth/calendar.readonly",
      "https://www.googleapis.com/auth/userinfo.email",
    ],
    testTool: "GOOGLECALENDAR_LIST_CALENDARS",
    testArguments: {},
    readTools: ["GOOGLECALENDAR_LIST_CALENDARS", "GOOGLECALENDAR_EVENTS_LIST"],
    optional: true,
    google: true,
    note: "Google OAuth stays optional and needs a Google-approved app for public accounts.",
  },
  {
    toolkit: "googlesheets",
    name: "Google Sheets",
    category: "Data",
    mark: "GS",
    description: "Read one spreadsheet at a time. The customer supplies the spreadsheet id.",
    scopes: [
      "https://www.googleapis.com/auth/spreadsheets.readonly",
      "https://www.googleapis.com/auth/drive.metadata.readonly",
      "https://www.googleapis.com/auth/userinfo.email",
    ],
    testTool: "GOOGLESHEETS_GET_SPREADSHEET_INFO",
    testArguments: null,
    requiresTestInput: "spreadsheetId",
    readTools: ["GOOGLESHEETS_GET_SPREADSHEET_INFO", "GOOGLESHEETS_GET_SHEET_NAMES"],
    optional: true,
    google: true,
    note: "A connection can be active before a spreadsheet is chosen. It is not called healthy until a read succeeds.",
  },
  {
    toolkit: "outlook",
    name: "Outlook",
    category: "Email",
    mark: "OL",
    description: "Read the Microsoft mailbox connected by the customer.",
    scopes: ["User.Read", "Mail.Read"],
    testTool: "OUTLOOK_GET_PROFILE",
    testArguments: {},
    readTools: ["OUTLOOK_GET_PROFILE", "OUTLOOK_LIST_MESSAGES"],
    optional: false,
    google: false,
    note: "Microsoft tenants can require administrator consent. Avenoris reports that result; it does not bypass it.",
  },
  {
    toolkit: "microsoft_365",
    name: "Microsoft Calendar",
    category: "Calendar",
    mark: "MC",
    description: "Read Microsoft calendars for availability and scheduling proposals.",
    scopes: ["User.Read", "Calendars.Read"],
    testTool: "MICROSOFT_365_LIST_CALENDARS",
    testArguments: {},
    readTools: ["MICROSOFT_365_LIST_CALENDARS", "MICROSOFT_365_LIST_EVENTS"],
    optional: false,
    google: false,
    note: "Microsoft 365 may need admin consent in managed tenants.",
  },
  {
    toolkit: "slack",
    name: "Slack",
    category: "Messaging",
    mark: "SL",
    description: "Read channels visible to the connected Slack user. No message is sent.",
    scopes: ["channels:read", "users:read", "team:read"],
    testTool: "SLACK_TEST_AUTH",
    testArguments: {},
    readTools: ["SLACK_TEST_AUTH", "SLACK_LIST_ALL_CHANNELS"],
    optional: false,
    google: false,
    note: "A workspace owner may need to approve the app installation.",
  },
  {
    toolkit: "notion",
    name: "Notion",
    category: "Knowledge",
    mark: "NO",
    description: "Read workspace users and search pages the customer shared with the app.",
    scopes: [],
    testTool: "NOTION_LIST_USERS",
    testArguments: {},
    readTools: ["NOTION_LIST_USERS", "NOTION_SEARCH_NOTION_PAGE"],
    optional: false,
    google: false,
    note: "Notion uses capabilities instead of OAuth scopes. The managed app must allow read content.",
  },
  {
    toolkit: "hubspot",
    name: "HubSpot",
    category: "CRM",
    mark: "HS",
    description: "Read account identity and CRM records. No create or update action is enabled.",
    scopes: ["oauth", "crm.objects.contacts.read", "crm.objects.companies.read"],
    testTool: "HUBSPOT_WHO_AM_I",
    testArguments: {},
    readTools: ["HUBSPOT_WHO_AM_I", "HUBSPOT_LIST_CONTACTS", "HUBSPOT_SEARCH_CONTACTS_BY_CRITERIA"],
    optional: false,
    google: false,
    note: "The connected HubSpot user needs read access to the CRM objects.",
  },
]);

const APP_BY_TOOLKIT = new Map(COMPOSIO_APPS.map((app) => [app.toolkit, app]));
const APP_BY_TOOL = new Map();
for (const app of COMPOSIO_APPS) {
  for (const tool of app.readTools) APP_BY_TOOL.set(tool, app);
}

export class ComposioError extends Error {
  constructor(code, message, status = 400, detail = null, retryable = false) {
    super(message);
    this.name = "ComposioError";
    this.code = code;
    this.status = status;
    this.detail = detail;
    this.retryable = retryable;
  }
}

export function composioConfigured(env) {
  return typeof env?.COMPOSIO_API_KEY === "string" && env.COMPOSIO_API_KEY.trim().length >= 10;
}

export function composioBaseUrl(env) {
  const value =
    typeof env?.COMPOSIO_BASE_URL === "string" && env.COMPOSIO_BASE_URL.trim()
      ? env.COMPOSIO_BASE_URL.trim()
      : DEFAULT_BASE_URL;
  return value.replace(/\/+$/, "");
}

function origin(env, requestUrl) {
  return String(env?.APP_ORIGIN || (requestUrl ? new URL(requestUrl).origin : "")).replace(/\/+$/, "");
}

function nowIso() {
  return new Date().toISOString();
}

export function monthKey(date = new Date()) {
  return date.toISOString().slice(0, 7);
}

function parseJson(value, fallback) {
  try {
    const parsed = JSON.parse(value ?? "");
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function redactSecrets(value) {
  return String(value ?? "")
    .replace(/\b(?:ak|sk|pk)_[A-Za-z0-9_-]{8,}\b/g, "[redacted]")
    .replace(/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, "[redacted]")
    .replace(/\bxox[baprs]-[A-Za-z0-9-]{8,}\b/g, "[redacted]")
    .replace(/\bya29\.[A-Za-z0-9_-]{8,}/g, "[redacted]")
    .replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, "[redacted]")
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, "[redacted]")
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer [redacted]");
}

function cleanText(value, max = 300) {
  return redactSecrets(value)
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function sanitizeValue(value, depth = 0) {
  if (depth > 6) return "[truncated]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    const stripped = redactSecrets(value);
    return stripped.length > 4000 ? `${stripped.slice(0, 4000)}…` : stripped;
  }
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => sanitizeValue(item, depth + 1));
  }
  if (typeof value === "object") {
    const clean = {};
    for (const [key, nested] of Object.entries(value).slice(0, 80)) {
      if (/(token|secret|password|authorization|cookie|api[_-]?key|private[_-]?key)/i.test(key)) {
        clean[key] = "[redacted]";
      } else {
        clean[key] = sanitizeValue(nested, depth + 1);
      }
    }
    return clean;
  }
  return null;
}

function sanitizedJson(value, max) {
  let text;
  try {
    text = JSON.stringify(sanitizeValue(value));
  } catch {
    text = "{}";
  }
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function appForTool(toolSlug) {
  return APP_BY_TOOL.get(String(toolSlug || "").toUpperCase()) || null;
}

function appFor(toolkit) {
  return APP_BY_TOOLKIT.get(String(toolkit || "").toLowerCase()) || null;
}

function catalogView(env) {
  return COMPOSIO_APPS.map((app) => ({
    id: app.toolkit,
    toolkit: app.toolkit,
    name: app.name,
    category: app.category,
    mark: app.mark,
    description: app.description,
    optional: app.optional,
    google: app.google,
    note: app.note,
    scopes: app.scopes,
    testTool: app.testTool,
    requiresTestInput: app.requiresTestInput || null,
    readTools: app.readTools,
    configured: composioConfigured(env),
  }));
}

function connectionView(row, env) {
  if (!row) return null;
  const app = appFor(row.toolkit_slug);
  return {
    toolkit: row.toolkit_slug,
    name: app?.name || row.toolkit_slug,
    category: app?.category || "",
    mark: app?.mark || "",
    status: row.status,
    statusReason: row.status_reason || "",
    label: row.account_label || "",
    accountConfigured: Boolean(row.connected_account_id),
    lastCheckedAt: row.last_checked_at,
    lastVerifiedAt: row.last_verified_at,
    lastTestAt: row.last_test_at,
    lastTestTool: row.last_test_tool,
    lastTestDetail: row.last_test_detail || "",
    connectedBy: row.connected_by,
    updatedAt: row.updated_at,
    configured: composioConfigured(env),
  };
}

async function composioFetch(env, path, { method = "GET", body, retries = 2 } = {}) {
  if (!composioConfigured(env)) {
    throw new ComposioError(
      "COMPOSIO_NOT_CONFIGURED",
      "Composio is not configured on this server. Add COMPOSIO_API_KEY as a Worker secret.",
      503,
    );
  }
  const url = `${composioBaseUrl(env)}${path.startsWith("/") ? path : `/${path}`}`;
  let attempt = 0;
  while (true) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await fetch(url, {
        method,
        headers: {
          "x-api-key": env.COMPOSIO_API_KEY.trim(),
          accept: "application/json",
          ...(body !== undefined ? { "content-type": "application/json" } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: controller.signal,
      });
      const raw = await response.text();
      let data = null;
      try {
        data = raw ? JSON.parse(raw) : null;
      } catch {
        data = null;
      }
      if (response.ok) return data || {};
      const retryable =
        response.status === 429 || [500, 502, 503, 504].includes(response.status);
      if (retryable && attempt < retries) {
        const retryAfter = Number(response.headers.get("retry-after"));
        const delay = Number.isFinite(retryAfter) && retryAfter > 0
          ? Math.min(retryAfter * 1000, 5000)
          : 400 * 2 ** attempt;
        attempt += 1;
        await new Promise((resolve) => setTimeout(resolve, delay));
        continue;
      }
      const upstreamMessage = data?.error?.message || data?.message || "";
      throw new ComposioError(
        response.status === 429 ? "COMPOSIO_RATE_LIMITED" : "COMPOSIO_API_ERROR",
        response.status === 429
          ? "Composio rate limit reached. The request was not retried further."
          : cleanText(upstreamMessage || `Composio returned HTTP ${response.status}.`, 240),
        502,
        {
          upstreamStatus: response.status,
          requestId: data?.error?.request_id || null,
          retryable,
        },
        retryable,
      );
    } catch (error) {
      if (error instanceof ComposioError) throw error;
      if (attempt < retries) {
        attempt += 1;
        await new Promise((resolve) => setTimeout(resolve, 400 * 2 ** attempt));
        continue;
      }
      throw new ComposioError(
        "COMPOSIO_UNREACHABLE",
        "Composio could not be reached. No connection state was changed.",
        502,
        null,
        true,
      );
    } finally {
      clearTimeout(timer);
    }
  }
}

async function authConfigRow(platformStore, toolkit) {
  return platformStore.first(
    "SELECT * FROM composio_auth_configs WHERE toolkit_slug = ? LIMIT 1",
    toolkit,
  );
}

async function ensureAuthConfig({ platformStore, env, app }) {
  const stored = await authConfigRow(platformStore, app.toolkit);
  if (stored?.auth_config_id) return stored;
  const list = await composioFetch(
    env,
    `/auth_configs?toolkit_slug=${encodeURIComponent(app.toolkit)}&limit=50`,
  );
  const items = Array.isArray(list?.items) ? list.items : [];
  const preferred = items.find(
    (item) =>
      item?.is_composio_managed === true &&
      item?.status === "ENABLED" &&
      (!item?.toolkit?.slug || item.toolkit.slug === app.toolkit) &&
      /avenoris/i.test(String(item?.name || "")),
  );
  let selected = preferred;
  if (!selected) {
    const payload = {
      toolkit: { slug: app.toolkit },
      auth_config: {
        type: "use_composio_managed_auth",
        name: `Avenoris read-only ${app.name}`.slice(0, 80),
        ...(app.scopes.length ? { credentials: { scopes: app.scopes.join(",") } } : {}),
      },
    };
    let created;
    try {
      created = await composioFetch(env, "/auth_configs", { method: "POST", body: payload, retries: 0 });
    } catch (error) {
      throw new ComposioError(
        "COMPOSIO_AUTH_CONFIG_FAILED",
        `Composio could not create the managed ${app.name} config. ${cleanText(error?.message, 180)}`,
        502,
        { toolkit: app.toolkit },
      );
    }
    const id = created?.auth_config?.id || created?.id;
    if (!id) {
      throw new ComposioError(
        "COMPOSIO_AUTH_CONFIG_FAILED",
        `Composio did not return an auth config id for ${app.name}.`,
        502,
      );
    }
    selected = {
      id,
      auth_scheme: created?.auth_config?.auth_scheme || "OAUTH2",
      is_composio_managed: true,
      name: payload.auth_config.name,
    };
  }
  const now = nowIso();
  await platformStore.run(
    `INSERT INTO composio_auth_configs
       (toolkit_slug, auth_config_id, name, auth_scheme, managed, scopes_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(toolkit_slug) DO UPDATE SET
       auth_config_id = excluded.auth_config_id,
       name = excluded.name,
       auth_scheme = excluded.auth_scheme,
       managed = excluded.managed,
       scopes_json = excluded.scopes_json,
       updated_at = excluded.updated_at`,
    app.toolkit,
    selected.id,
    String(selected.name || "").slice(0, 120),
    String(selected.auth_scheme || "OAUTH2").slice(0, 32),
    selected.is_composio_managed === false ? 0 : 1,
    JSON.stringify(app.scopes),
    now,
    now,
  );
  return authConfigRow(platformStore, app.toolkit);
}

async function addEvent(platformStore, businessId, kind, detail, now = nowIso()) {
  await platformStore.run(
    "INSERT INTO composio_events (id, business_id, kind, detail, created_at) VALUES (?, ?, ?, ?, ?)",
    crypto.randomUUID(),
    businessId,
    String(kind).slice(0, 80),
    cleanText(detail, 300),
    now,
  );
}

export async function getLimits(platformStore, businessId) {
  const row = await platformStore.first(
    "SELECT * FROM composio_limits WHERE business_id = ? LIMIT 1",
    businessId,
  );
  return {
    monthlyToolLimit: Number(row?.monthly_tool_limit || DEFAULT_TENANT_TOOL_LIMIT),
    monthlyFailureLimit: Number(row?.monthly_failure_limit || DEFAULT_TENANT_FAILURE_LIMIT),
    enabled: row ? Number(row.enabled) === 1 : true,
    updatedAt: row?.updated_at || null,
  };
}

export async function setLimits({ platformStore, businessId, userId, monthlyToolLimit, monthlyFailureLimit, enabled }) {
  const toolLimit = Number(monthlyToolLimit);
  const failureLimit = Number(monthlyFailureLimit);
  if (!Number.isInteger(toolLimit) || toolLimit < 1 || toolLimit > 100_000) {
    throw new ComposioError("LIMIT_INVALID", "The monthly tool limit must be 1 to 100000.", 400);
  }
  if (!Number.isInteger(failureLimit) || failureLimit < 1 || failureLimit > 10_000) {
    throw new ComposioError("LIMIT_INVALID", "The monthly failure limit must be 1 to 10000.", 400);
  }
  const now = nowIso();
  await platformStore.run(
    `INSERT INTO composio_limits
       (business_id, monthly_tool_limit, monthly_failure_limit, enabled, updated_by, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(business_id) DO UPDATE SET
       monthly_tool_limit = excluded.monthly_tool_limit,
       monthly_failure_limit = excluded.monthly_failure_limit,
       enabled = excluded.enabled,
       updated_by = excluded.updated_by,
       updated_at = excluded.updated_at`,
    businessId,
    toolLimit,
    failureLimit,
    enabled === false ? 0 : 1,
    userId,
    now,
  );
  await addEvent(platformStore, businessId, "limits.updated", `Monthly call limit ${toolLimit}.`, now);
  return getLimits(platformStore, businessId);
}

export async function localUsage({ platformStore, businessId, month = monthKey() }) {
  const rows = await platformStore.all(
    `SELECT toolkit_slug, tool_calls, failures, trigger_events, last_call_at
       FROM composio_usage
      WHERE month = ? AND business_id = ?
      ORDER BY toolkit_slug ASC`,
    month,
    businessId,
  );
  const byToolkit = rows.map((row) => ({
    toolkit: row.toolkit_slug,
    toolCalls: Number(row.tool_calls || 0),
    failures: Number(row.failures || 0),
    triggerEvents: Number(row.trigger_events || 0),
    lastCallAt: row.last_call_at,
  }));
  return {
    month,
    toolCalls: byToolkit.reduce((sum, row) => sum + row.toolCalls, 0),
    failures: byToolkit.reduce((sum, row) => sum + row.failures, 0),
    triggerEvents: byToolkit.reduce((sum, row) => sum + row.triggerEvents, 0),
    byToolkit,
  };
}

async function projectLocalUsage(platformStore, month = monthKey()) {
  const row = await platformStore.first(
    `SELECT COALESCE(SUM(tool_calls), 0) AS calls,
            COALESCE(SUM(failures), 0) AS failures,
            COALESCE(SUM(trigger_events), 0) AS triggers
       FROM composio_usage WHERE month = ?`,
    month,
  );
  return {
    month,
    toolCalls: Number(row?.calls || 0),
    failures: Number(row?.failures || 0),
    triggerEvents: Number(row?.triggers || 0),
  };
}

async function incrementUsage({ platformStore, businessId, toolkit, failed = false, now = nowIso() }) {
  const month = monthKey(new Date(now));
  await platformStore.run(
    `INSERT INTO composio_usage
       (month, business_id, toolkit_slug, tool_calls, failures, trigger_events, last_call_at, updated_at)
     VALUES (?, ?, ?, 1, ?, 0, ?, ?)
     ON CONFLICT(month, business_id, toolkit_slug) DO UPDATE SET
       tool_calls = composio_usage.tool_calls + 1,
       failures = composio_usage.failures + (?),
       last_call_at = excluded.last_call_at,
       updated_at = excluded.updated_at`,
    month,
    businessId,
    toolkit,
    failed ? 1 : 0,
    now,
    now,
    failed ? 1 : 0,
  );
}

function projectLimit(env) {
  const configured = Number(env?.COMPOSIO_PROJECT_MONTHLY_TOOL_LIMIT);
  return Number.isInteger(configured) && configured > 0 ? configured : DEFAULT_PROJECT_TOOL_LIMIT;
}

async function assertUsageAllowed({ platformStore, env, businessId, month = monthKey() }) {
  const limits = await getLimits(platformStore, businessId);
  if (!limits.enabled) {
    throw new ComposioError("COMPOSIO_DISABLED", "Composio is disabled for this customer.", 403);
  }
  const usage = await localUsage({ platformStore, businessId, month });
  if (usage.toolCalls >= limits.monthlyToolLimit) {
    throw new ComposioError(
      "COMPOSIO_TENANT_LIMIT_REACHED",
      "This customer reached its monthly Composio call limit. No call was sent and no plan change was made.",
      429,
    );
  }
  if (usage.failures >= limits.monthlyFailureLimit) {
    throw new ComposioError(
      "COMPOSIO_FAILURE_LIMIT_REACHED",
      "This customer reached its monthly failure limit. Fix the connection before retrying.",
      429,
    );
  }
  const project = await projectLocalUsage(platformStore, month);
  if (project.toolCalls >= projectLimit(env)) {
    throw new ComposioError(
      "COMPOSIO_PROJECT_LIMIT_REACHED",
      "The project safety limit is reached. No call was sent and no plan change was made.",
      429,
    );
  }
  return limits;
}

function viewExecution(row) {
  return {
    id: row.id,
    toolkit: row.toolkit_slug,
    tool: row.tool_slug,
    status: row.status,
    actorType: row.actor_type,
    idempotencyKey: row.idempotency_key,
    result: parseJson(row.result_json, {}),
    error: row.error_message || null,
    errorCode: row.error_code || null,
    logId: row.composio_log_id || null,
    durationMs: row.duration_ms,
    createdAt: row.created_at,
    completedAt: row.completed_at,
    duplicate: false,
  };
}

async function existingExecution(platformStore, businessId, idempotencyKey) {
  return platformStore.first(
    "SELECT * FROM composio_executions WHERE business_id = ? AND idempotency_key = ? LIMIT 1",
    businessId,
    idempotencyKey,
  );
}

function validIdempotencyKey(value) {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/.test(value);
}

export async function executeTool({
  platformStore,
  env,
  businessId,
  toolSlug,
  args = {},
  idempotencyKey,
  actorType = "owner",
  actorId = null,
}) {
  if (!validIdempotencyKey(idempotencyKey)) {
    throw new ComposioError(
      "IDEMPOTENCY_KEY_REQUIRED",
      "Use an idempotency key of 8 to 128 letters, numbers, dots, dashes, colons or underscores.",
      400,
    );
  }
  const app = appForTool(toolSlug);
  if (!app) {
    throw new ComposioError(
      "TOOL_NOT_ALLOWED",
      "That tool is not in the Avenoris read-only allowlist. Arbitrary tools are not accepted.",
      403,
    );
  }
  if (app.requiresTestInput && app.testTool === toolSlug) {
    const required = app.requiresTestInput;
    if (!args || typeof args[required] !== "string" || !args[required].trim()) {
      throw new ComposioError(
        "TEST_INPUT_REQUIRED",
        `This read test needs ${required}. No tool call was made.`,
        400,
      );
    }
  }
  if (!app.readTools.includes(toolSlug)) {
    throw new ComposioError("TOOL_NOT_ALLOWED", "Only read-only tools are enabled.", 403);
  }
  const previous = await existingExecution(platformStore, businessId, idempotencyKey);
  if (previous) {
    if (previous.status === "running") {
      throw new ComposioError(
        "COMPOSIO_EXECUTION_IN_PROGRESS",
        "An execution with this idempotency key is still running. Wait before retrying.",
        409,
      );
    }
    return { ...viewExecution(previous), duplicate: true };
  }
  const connection = await platformStore.first(
    "SELECT * FROM composio_connections WHERE business_id = ? AND toolkit_slug = ? LIMIT 1",
    businessId,
    app.toolkit,
  );
  if (!connection?.connected_account_id) {
    throw new ComposioError(
      "COMPOSIO_NOT_CONNECTED",
      `${app.name} is not connected for this customer.`,
      409,
    );
  }
  if (!["active", "verified"].includes(connection.status)) {
    throw new ComposioError(
      "COMPOSIO_CONNECTION_UNHEALTHY",
      `${app.name} is ${connection.status}. Reconnect before running a tool.`,
      409,
    );
  }
  const now = nowIso();
  const month = monthKey();
  await assertUsageAllowed({ platformStore, env, businessId, month });
  const id = crypto.randomUUID();
  try {
    await platformStore.run(
      `INSERT INTO composio_executions
         (id, business_id, connection_id, toolkit_slug, tool_slug, risk, actor_type,
          actor_id, idempotency_key, status, arguments_json, result_json, created_at)
       VALUES (?, ?, ?, ?, ?, 'read', ?, ?, ?, 'running', ?, '{}', ?)`,
      id,
      businessId,
      connection.id,
      app.toolkit,
      toolSlug,
      actorType,
      actorId,
      idempotencyKey,
      sanitizedJson(args, MAX_ARGUMENT_CHARS),
      now,
    );
  } catch (error) {
    const raced = await existingExecution(platformStore, businessId, idempotencyKey);
    if (raced) return { ...viewExecution(raced), duplicate: true };
    throw error;
  }
  await incrementUsage({
    platformStore,
    businessId,
    toolkit: app.toolkit,
    failed: false,
    now,
  });
  const started = Date.now();
  let result;
  try {
    result = await composioFetch(env, `/tools/execute/${encodeURIComponent(toolSlug)}`, {
      method: "POST",
      body: {
        connected_account_id: connection.connected_account_id,
        user_id: `avenoris_${businessId}`,
        arguments: args && typeof args === "object" ? args : {},
        version: "latest",
      },
    });
  } catch (error) {
    const completedAt = nowIso();
    const status = error instanceof ComposioError && error.code === "COMPOSIO_RATE_LIMITED"
      ? "rate_limited"
      : "failed";
    await platformStore.run(
      `UPDATE composio_executions SET status = ?, error_code = ?, error_message = ?,
         duration_ms = ?, completed_at = ? WHERE id = ? AND business_id = ?`,
      status,
      error?.code || "COMPOSIO_CALL_FAILED",
      cleanText(error?.message, 300),
      Date.now() - started,
      completedAt,
      id,
      businessId,
    );
    if (status !== "rate_limited") {
      await platformStore.run(
        `UPDATE composio_usage SET failures = failures + 1, updated_at = ?
          WHERE month = ? AND business_id = ? AND toolkit_slug = ?`,
        completedAt,
        month,
        businessId,
        app.toolkit,
      );
    }
    await addEvent(platformStore, businessId, "tool.failed", `${toolSlug}: ${cleanText(error?.message, 180)}`, completedAt);
    throw error;
  }
  const completedAt = nowIso();
  const successful = result?.successful === true && !result?.error;
  const status = successful ? "completed" : "failed";
  await platformStore.run(
    `UPDATE composio_executions SET status = ?, result_json = ?, error_code = ?, error_message = ?,
       composio_log_id = ?, duration_ms = ?, completed_at = ? WHERE id = ? AND business_id = ?`,
    status,
    sanitizedJson(result?.data ?? {}, MAX_RESULT_CHARS),
    successful ? null : "COMPOSIO_TOOL_FAILED",
    successful ? null : cleanText(result?.error || "The provider rejected the read action.", 300),
    cleanText(result?.log_id, 120) || null,
    Date.now() - started,
    completedAt,
    id,
    businessId,
  );
  if (!successful) {
    await platformStore.run(
      `UPDATE composio_usage SET failures = failures + 1, updated_at = ?
        WHERE month = ? AND business_id = ? AND toolkit_slug = ?`,
      completedAt,
      month,
      businessId,
      app.toolkit,
    );
    await addEvent(platformStore, businessId, "tool.failed", `${toolSlug}: provider rejected the read action.`, completedAt);
  }
  const row = await platformStore.first(
    "SELECT * FROM composio_executions WHERE id = ? AND business_id = ? LIMIT 1",
    id,
    businessId,
  );
  return viewExecution(row);
}

async function connectionByToolkit(platformStore, businessId, toolkit) {
  return platformStore.first(
    "SELECT * FROM composio_connections WHERE business_id = ? AND toolkit_slug = ? LIMIT 1",
    businessId,
    toolkit,
  );
}

async function updateConnection(platformStore, connectionId, businessId, fields) {
  const sets = [];
  const values = [];
  for (const [column, value] of Object.entries(fields)) {
    sets.push(`${column} = ?`);
    values.push(value);
  }
  sets.push("updated_at = ?");
  values.push(nowIso());
  values.push(connectionId, businessId);
  await platformStore.run(
    `UPDATE composio_connections SET ${sets.join(", ")} WHERE id = ? AND business_id = ?`,
    ...values,
  );
  return platformStore.first(
    "SELECT * FROM composio_connections WHERE id = ? AND business_id = ? LIMIT 1",
    connectionId,
    businessId,
  );
}

function accountStatus(value) {
  const status = String(value || "").toUpperCase();
  if (status === "ACTIVE") return "active";
  if (["INITIALIZING", "INITIATED", "PENDING"].includes(status)) return "pending";
  if (status === "EXPIRED") return "expired";
  if (status === "REVOKED") return "revoked";
  if (status === "FAILED") return "failed";
  if (status === "INACTIVE") return "failed";
  return "failed";
}

function accountLabel(account, fallback) {
  const val = account?.state?.val || {};
  return cleanText(
    val.email || val.username || val.account_id || account?.alias || fallback || "",
    120,
  );
}

async function syncAccount({ platformStore, env, connection, test = false, testArgs = {} }) {
  if (!connection?.connected_account_id) {
    throw new ComposioError("COMPOSIO_NOT_CONNECTED", "This app has no connected account.", 409);
  }
  const account = await composioFetch(
    env,
    `/connected_accounts/${encodeURIComponent(connection.connected_account_id)}`,
  );
  const remoteStatus = String(account?.status || "").toUpperCase();
  let status = accountStatus(remoteStatus);
  let reason = cleanText(account?.status_reason || "", 240);
  if (status === "pending" && remoteStatus === "INACTIVE") {
    reason = "The connected account is disabled in Composio.";
  }
  const label = accountLabel(account, connection.account_label);
  const checkedAt = nowIso();
  let updated = await updateConnection(platformStore, connection.id, connection.business_id, {
    status,
    status_reason: reason,
    account_label: label,
    last_checked_at: checkedAt,
  });
  if (status === "active" && test) {
    const app = appFor(connection.toolkit_slug);
    if (!app) return connectionView(updated, env);
    if (app.requiresTestInput && !testArgs?.[app.requiresTestInput]) {
      updated = await updateConnection(platformStore, connection.id, connection.business_id, {
        status: connection.status === "verified" ? "verified" : "active",
        last_test_detail: connection.status === "verified"
          ? "Connection already verified. Add the input again to repeat the read test."
          : `Connection active. Enter ${app.requiresTestInput} to test a read.`,
      });
      return connectionView(updated, env);
    }
    try {
      const execution = await executeTool({
        platformStore,
        env,
        businessId: connection.business_id,
        toolSlug: app.testTool,
        args: testArgs || app.testArguments || {},
        idempotencyKey: `test:${connection.id}:${Date.now()}`,
        actorType: "owner",
      });
      if (execution.status === "completed") {
        updated = await updateConnection(platformStore, connection.id, connection.business_id, {
          status: "verified",
          status_reason: "",
          last_verified_at: nowIso(),
          last_test_at: nowIso(),
          last_test_tool: app.testTool,
          last_test_detail: "Read action completed. Connection verified.",
        });
      } else if (execution.status === "rate_limited") {
        updated = await updateConnection(platformStore, connection.id, connection.business_id, {
          status: "active",
          status_reason: "The connection is active; the read test hit a rate limit and can be retried.",
          last_test_at: nowIso(),
          last_test_tool: app.testTool,
          last_test_detail: "Connection active. The read test hit a rate limit.",
        });
      } else {
        updated = await updateConnection(platformStore, connection.id, connection.business_id, {
          status: "failed",
          status_reason: execution.error || "The read test failed.",
          last_test_at: nowIso(),
          last_test_tool: app.testTool,
          last_test_detail: cleanText(execution.error || "The read test failed.", 240),
        });
      }
    } catch (error) {
      const code = error instanceof ComposioError ? error.code : "";
      const rateLimited = code === "COMPOSIO_RATE_LIMITED";
      const blockedByGuard = [
        "COMPOSIO_TENANT_LIMIT_REACHED",
        "COMPOSIO_FAILURE_LIMIT_REACHED",
        "COMPOSIO_PROJECT_LIMIT_REACHED",
        "COMPOSIO_DISABLED",
      ].includes(code);
      /* A usage guard is not a broken provider connection. Keep the stored
         healthy state and report that the test could not run. */
      const keepHealthy = rateLimited || blockedByGuard;
      updated = await updateConnection(platformStore, connection.id, connection.business_id, {
        status: keepHealthy
          ? (connection.status === "verified" ? "verified" : "active")
          : "failed",
        status_reason: cleanText(error?.message || "The read test failed.", 240),
        last_test_at: nowIso(),
        last_test_tool: app.testTool,
        last_test_detail: cleanText(error?.message || "The read test failed.", 240),
      });
    }
  }
  return connectionView(updated, env);
}

export async function connectComposioApp({
  platformStore,
  env,
  requestUrl,
  businessId,
  userId,
  toolkit,
}) {
  const app = appFor(toolkit);
  if (!app) throw new ComposioError("UNKNOWN_APP", "Unknown application.", 404);
  if (!encryptionConfigured(env)) {
    throw new ComposioError(
      "ENCRYPTION_KEY_MISSING",
      "INTEGRATION_ENCRYPTION_KEY is not configured. The connection link cannot be stored.",
      503,
    );
  }
  if (!composioConfigured(env)) {
    throw new ComposioError(
      "COMPOSIO_NOT_CONFIGURED",
      "Composio is not configured on this server.",
      503,
    );
  }
  const existing = await connectionByToolkit(platformStore, businessId, app.toolkit);
  if (existing?.connected_account_id && ["active", "verified"].includes(existing.status)) {
    throw new ComposioError(
      "COMPOSIO_ALREADY_CONNECTED",
      `${app.name} is already connected. Disconnect it before starting a new account.`,
      409,
    );
  }
  /* A pending, failed or expired attempt may already own an account at
     Composio. Remove that account before a new sign-in so a retry cannot leave
     an orphan that still has access. Best effort: a 404 is already gone. */
  if (existing?.connected_account_id) {
    try {
      await composioFetch(
        env,
        `/connected_accounts/${encodeURIComponent(existing.connected_account_id)}`,
        { method: "DELETE", retries: 0 },
      );
    } catch (error) {
      if (!(error instanceof ComposioError && error.detail?.upstreamStatus === 404)) {
        await addEvent(platformStore, businessId, "connect.cleanup_failed", `${app.name} old account was not removed.`);
        throw new ComposioError(
          "COMPOSIO_RECONNECT_CLEANUP_FAILED",
          `The old ${app.name} account could not be removed at Composio. Reconnect was stopped so the old grant is not left behind.`,
          502,
        );
      }
    }
  }
  const authConfig = await ensureAuthConfig({ platformStore, env, app });
  const now = nowIso();
  const connectionId = existing?.id || crypto.randomUUID();
  await platformStore.run(
    `INSERT INTO composio_connections
       (id, business_id, toolkit_slug, auth_config_id, alias, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)
     ON CONFLICT(business_id, toolkit_slug) DO UPDATE SET
       auth_config_id = excluded.auth_config_id,
       alias = excluded.alias,
       status = 'pending',
       status_reason = '',
       updated_at = excluded.updated_at`,
    connectionId,
    businessId,
    app.toolkit,
    authConfig.auth_config_id,
    `avenoris_${businessId}_${app.toolkit}`.slice(0, 100),
    now,
    now,
  );
  const state = randomToken(32);
  const stateHash = await sha256(state);
  const base = origin(env, requestUrl);
  if (!base) {
    throw new ComposioError("APP_ORIGIN_MISSING", "APP_ORIGIN is required for the connection callback.", 503);
  }
  const callbackUrl = `${base}/api/public/composio/callback?state=${encodeURIComponent(state)}`;
  let link;
  try {
    link = await composioFetch(env, "/connected_accounts/link", {
      method: "POST",
      retries: 0,
      body: {
        auth_config_id: authConfig.auth_config_id,
        user_id: `avenoris_${businessId}`,
        callback_url: callbackUrl,
        alias: `avenoris_${businessId}_${app.toolkit}`.slice(0, 100),
      },
    });
  } catch (error) {
    await updateConnection(platformStore, connectionId, businessId, {
      status: "failed",
      status_reason: cleanText(error?.message, 240),
    });
    throw error;
  }
  const connectedAccountId = String(link?.connected_account_id || "");
  if (!link?.redirect_url || !connectedAccountId) {
    throw new ComposioError(
      "COMPOSIO_LINK_INCOMPLETE",
      "Composio did not return a redirect URL and connected account id.",
      502,
    );
  }
  const expiresAt = link?.expires_at || new Date(Date.now() + STATE_TTL_MS).toISOString();
  await platformStore.run(
    `INSERT INTO composio_link_states
       (state_hash, business_id, toolkit_slug, connection_id, connected_account_id,
        callback_url, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    stateHash,
    businessId,
    app.toolkit,
    connectionId,
    connectedAccountId,
    /* Never persist the raw state. Only the hash is needed for the callback. */
    callbackUrl.split("?")[0],
    expiresAt,
    now,
  );
  await updateConnection(platformStore, connectionId, businessId, {
    connected_account_id: connectedAccountId,
    status: "pending",
    last_test_detail: "Waiting for the customer to finish the hosted sign-in.",
    connected_by: userId || null,
  });
  await addEvent(platformStore, businessId, "connect.started", `${app.name} sign-in started.`, now);
  return {
    redirectUrl: link.redirect_url,
    expiresAt,
    toolkit: app.toolkit,
    requiresExternalBrowser: true,
  };
}

export async function completeComposioCallback({ platformStore, env, state, queryStatus, connectedAccountId }) {
  if (!state) throw new ComposioError("STATE_MISSING", "The callback has no state.", 400);
  const stateHash = await sha256(state);
  const row = await platformStore.first(
    "SELECT * FROM composio_link_states WHERE state_hash = ? LIMIT 1",
    stateHash,
  );
  if (!row) throw new ComposioError("STATE_INVALID", "This callback state is unknown.", 400);
  if (row.used_at) throw new ComposioError("STATE_USED", "This callback state was already used.", 409);
  if (row.expires_at && row.expires_at < nowIso()) {
    throw new ComposioError("STATE_EXPIRED", "This callback state expired. Start the connection again.", 410);
  }
  const used = await platformStore.run(
    "UPDATE composio_link_states SET used_at = ? WHERE state_hash = ? AND used_at IS NULL",
    nowIso(),
    stateHash,
  );
  if (Number(used?.meta?.changes || 0) !== 1) {
    throw new ComposioError("STATE_USED", "This callback state was already used.", 409);
  }
  const connection = await platformStore.first(
    "SELECT * FROM composio_connections WHERE id = ? AND business_id = ? LIMIT 1",
    row.connection_id,
    row.business_id,
  );
  if (!connection) throw new ComposioError("CONNECTION_NOT_FOUND", "The connection no longer exists.", 404);
  if (connectedAccountId && connectedAccountId !== row.connected_account_id) {
    await updateConnection(platformStore, connection.id, connection.business_id, {
      status: "failed",
      status_reason: "The callback account id did not match the connection that Avenoris started.",
    });
    throw new ComposioError(
      "ACCOUNT_MISMATCH",
      "The callback account did not match this tenant's connection.",
      403,
    );
  }
  if (String(queryStatus || "").toLowerCase() === "failed") {
    const updated = await updateConnection(platformStore, connection.id, connection.business_id, {
      status: "failed",
      status_reason: "The customer did not finish the provider sign-in.",
      last_checked_at: nowIso(),
    });
    await addEvent(platformStore, connection.business_id, "connect.failed", `${connection.toolkit_slug} sign-in failed.`);
    return { toolkit: connection.toolkit_slug, status: updated.status };
  }
  const checked = await syncAccount({
    platformStore,
    env,
    connection,
    test: true,
  });
  await addEvent(
    platformStore,
    connection.business_id,
    checked.status === "verified" ? "connect.verified" : "connect.checked",
    `${connection.toolkit_slug}: ${checked.status}.`,
  );
  return { toolkit: connection.toolkit_slug, status: checked.status };
}

export async function checkComposioConnection({
  platformStore,
  env,
  businessId,
  toolkit,
  test = true,
  testArgs = {},
}) {
  const app = appFor(toolkit);
  if (!app) throw new ComposioError("UNKNOWN_APP", "Unknown application.", 404);
  const connection = await connectionByToolkit(platformStore, businessId, app.toolkit);
  if (!connection) throw new ComposioError("COMPOSIO_NOT_CONNECTED", `${app.name} is not connected.`, 404);
  const view = await syncAccount({ platformStore, env, connection, test, testArgs });
  await addEvent(
    platformStore,
    businessId,
    "connection.checked",
    `${app.name}: ${view.status}.`,
  );
  return view;
}

export async function disconnectComposioApp({ platformStore, env, businessId, toolkit }) {
  const app = appFor(toolkit);
  if (!app) throw new ComposioError("UNKNOWN_APP", "Unknown application.", 404);
  const connection = await connectionByToolkit(platformStore, businessId, app.toolkit);
  if (!connection || connection.status === "disconnected") {
    throw new ComposioError("COMPOSIO_NOT_CONNECTED", `${app.name} is not connected.`, 404);
  }
  if (connection.connected_account_id) {
    try {
      await composioFetch(
        env,
        `/connected_accounts/${encodeURIComponent(connection.connected_account_id)}`,
        { method: "DELETE" },
      );
    } catch (error) {
      if (!(error instanceof ComposioError && error.detail?.upstreamStatus === 404)) {
        throw new ComposioError(
          "COMPOSIO_DISCONNECT_FAILED",
          `Composio could not remove the ${app.name} account. The local connection was kept.`,
          502,
        );
      }
    }
  }
  const updated = await updateConnection(platformStore, connection.id, businessId, {
    status: "disconnected",
    status_reason: "Disconnected by the customer.",
    connected_account_id: null,
    last_checked_at: nowIso(),
    disconnected_at: nowIso(),
  });
  await platformStore.run(
    "DELETE FROM composio_link_states WHERE connection_id = ? AND business_id = ?",
    connection.id,
    businessId,
  );
  await addEvent(platformStore, businessId, "connection.disconnected", `${app.name} account removed.`);
  return connectionView(updated, env);
}

export async function createCustomerLink({
  platformStore,
  env,
  requestUrl,
  businessId,
  userId,
}) {
  const token = randomToken(32);
  const tokenHash = await sha256(token);
  const now = nowIso();
  const expiresAt = new Date(Date.now() + LINK_TTL_MS).toISOString();
  await platformStore.run(
    "UPDATE composio_link_tokens SET revoked_at = ? WHERE business_id = ? AND revoked_at IS NULL",
    now,
    businessId,
  );
  await platformStore.run(
    `INSERT INTO composio_link_tokens
       (id, business_id, token_hash, hint, created_by, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    crypto.randomUUID(),
    businessId,
    tokenHash,
    `••••${token.slice(-6)}`,
    userId,
    expiresAt,
    now,
  );
  const base = origin(env, requestUrl);
  if (!base) throw new ComposioError("APP_ORIGIN_MISSING", "APP_ORIGIN is required for the customer link.", 503);
  await addEvent(platformStore, businessId, "link.created", "A new private app link was created.", now);
  return { url: `${base}/apps/#${token}`, expiresAt, hint: `••••${token.slice(-6)}` };
}

export async function revokeCustomerLink({ platformStore, businessId }) {
  const now = nowIso();
  const result = await platformStore.run(
    "UPDATE composio_link_tokens SET revoked_at = ? WHERE business_id = ? AND revoked_at IS NULL",
    now,
    businessId,
  );
  await addEvent(platformStore, businessId, "link.revoked", "The private app link was revoked.", now);
  return { revoked: Number(result?.meta?.changes || 0) };
}

export async function resolveCustomerLink({ platformStore, token }) {
  if (typeof token !== "string" || token.length < 20 || token.length > 128) {
    throw new ComposioError("LINK_INVALID", "The private app link is invalid.", 401);
  }
  const tokenHash = await sha256(token);
  const row = await platformStore.first(
    `SELECT l.*, b.name AS business_name, b.slug AS business_slug, b.status AS business_status
       FROM composio_link_tokens l
       JOIN businesses b ON b.id = l.business_id
      WHERE l.token_hash = ? LIMIT 1`,
    tokenHash,
  );
  if (!row) throw new ComposioError("LINK_INVALID", "The private app link is invalid.", 401);
  if (row.revoked_at) throw new ComposioError("LINK_REVOKED", "This private app link was revoked.", 410);
  if (row.expires_at <= nowIso()) throw new ComposioError("LINK_EXPIRED", "This private app link expired.", 410);
  if (row.business_status !== "active") {
    throw new ComposioError("BUSINESS_INACTIVE", "This customer workspace is not active.", 403);
  }
  return {
    businessId: row.business_id,
    businessName: row.business_name,
    businessSlug: row.business_slug,
    tokenId: row.id,
    expiresAt: row.expires_at,
  };
}

export async function createServiceToken({ platformStore, businessId, userId }) {
  const token = randomToken(32);
  const tokenHash = await sha256(token);
  const now = nowIso();
  await platformStore.run(
    `INSERT INTO composio_service_tokens
       (id, business_id, token_hash, hint, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(business_id) DO UPDATE SET
       token_hash = excluded.token_hash,
       hint = excluded.hint,
       created_by = excluded.created_by,
       created_at = excluded.created_at,
       rotated_at = excluded.created_at,
       revoked_at = NULL`,
    crypto.randomUUID(),
    businessId,
    tokenHash,
    `••••${token.slice(-6)}`,
    userId,
    now,
  );
  await addEvent(platformStore, businessId, "service_token.created", "An n8n service token was created.", now);
  return { token, hint: `••••${token.slice(-6)}`, createdAt: now };
}

export async function revokeServiceToken({ platformStore, businessId }) {
  await platformStore.run(
    "UPDATE composio_service_tokens SET revoked_at = ? WHERE business_id = ? AND revoked_at IS NULL",
    nowIso(),
    businessId,
  );
  await addEvent(platformStore, businessId, "service_token.revoked", "The n8n service token was revoked.");
  return { revoked: true };
}

export async function resolveServiceToken({ platformStore, businessId, token }) {
  if (typeof token !== "string" || token.length < 20 || token.length > 128) {
    throw new ComposioError("SERVICE_TOKEN_INVALID", "The service token is invalid.", 401);
  }
  const tokenHash = await sha256(token);
  const row = await platformStore.first(
    `SELECT t.*, b.status AS business_status
       FROM composio_service_tokens t JOIN businesses b ON b.id = t.business_id
      WHERE t.business_id = ? AND t.token_hash = ? LIMIT 1`,
    businessId,
    tokenHash,
  );
  if (!row || row.revoked_at) {
    throw new ComposioError("SERVICE_TOKEN_INVALID", "The service token is invalid.", 401);
  }
  if (row.business_status !== "active") {
    throw new ComposioError("BUSINESS_INACTIVE", "This customer workspace is not active.", 403);
  }
  return { businessId: row.business_id, tokenId: row.id };
}

async function usageCache(platformStore) {
  const row = await platformStore.first(
    "SELECT * FROM composio_usage_cache WHERE scope = 'project' LIMIT 1",
  );
  if (!row) return null;
  return {
    fetchedAt: row.fetched_at,
    periodStart: row.period_start,
    periodEnd: row.period_end,
    ...parseJson(row.payload_json, {}),
    error: row.error || null,
  };
}

export async function syncProjectUsage({ platformStore, env }) {
  if (!composioConfigured(env)) {
    throw new ComposioError(
      "COMPOSIO_NOT_CONFIGURED",
      "Composio is not configured, so project usage cannot be read.",
      503,
    );
  }
  const now = new Date();
  const from = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  const to = now.getTime();
  const body = { from, to, entity_types: ["tool_calls", "sessions"] };
  const [summary, tools, toolkits, users] = await Promise.all([
    composioFetch(env, "/project/usage/summary", { method: "POST", body }),
    composioFetch(env, "/project/usage/tool_calls", {
      method: "POST",
      body: { from, to, group_by: "tool_slug", limit: 50 },
    }),
    composioFetch(env, "/project/usage/tool_calls", {
      method: "POST",
      body: { from, to, group_by: "toolkit_slug", limit: 50 },
    }),
    composioFetch(env, "/project/usage/tool_calls", {
      method: "POST",
      body: { from, to, group_by: "user_id", limit: 100 },
    }),
  ]);
  const payload = {
    totals: {
      toolCalls: Number(summary?.entities?.tool_calls?.total_quantity || 0),
      sessions: Number(summary?.entities?.sessions?.total_quantity || 0),
    },
    byTool: (tools?.groups || []).map((group) => ({
      key: group.key,
      count: Number(group.total_quantity || 0),
      events: Number(group.event_count || 0),
    })),
    byToolkit: (toolkits?.groups || []).map((group) => ({
      key: group.key,
      count: Number(group.total_quantity || 0),
      events: Number(group.event_count || 0),
    })),
    byUser: (users?.groups || []).map((group) => ({
      key: group.key,
      count: Number(group.total_quantity || 0),
      events: Number(group.event_count || 0),
    })),
  };
  const fetchedAt = nowIso();
  await platformStore.run(
    `INSERT INTO composio_usage_cache
       (scope, fetched_at, period_start, period_end, payload_json, error)
     VALUES ('project', ?, ?, ?, ?, NULL)
     ON CONFLICT(scope) DO UPDATE SET
       fetched_at = excluded.fetched_at,
       period_start = excluded.period_start,
       period_end = excluded.period_end,
       payload_json = excluded.payload_json,
       error = NULL`,
    fetchedAt,
    new Date(from).toISOString(),
    new Date(to).toISOString(),
    JSON.stringify(payload),
  );
  return { fetchedAt, periodStart: new Date(from).toISOString(), periodEnd: new Date(to).toISOString(), ...payload, error: null };
}

async function latestLinkToken(platformStore, businessId) {
  return platformStore.first(
    `SELECT id, hint, expires_at, revoked_at, created_at
       FROM composio_link_tokens WHERE business_id = ?
      ORDER BY created_at DESC LIMIT 1`,
    businessId,
  );
}

async function serviceTokenState(platformStore, businessId) {
  return platformStore.first(
    `SELECT id, hint, created_at, revoked_at FROM composio_service_tokens
      WHERE business_id = ? LIMIT 1`,
    businessId,
  );
}

function linkView(row) {
  if (!row) return { status: "not_created", hint: "", expiresAt: null };
  if (row.revoked_at) return { status: "revoked", hint: row.hint, expiresAt: row.expires_at };
  if (row.expires_at <= nowIso()) return { status: "expired", hint: row.hint, expiresAt: row.expires_at };
  return { status: "active", hint: row.hint, expiresAt: row.expires_at, createdAt: row.created_at };
}

async function businessOverview({ platformStore, env, business }) {
  const [connections, links, service, limits, usage, executions, events] = await Promise.all([
    platformStore.all(
      "SELECT * FROM composio_connections WHERE business_id = ? ORDER BY toolkit_slug ASC",
      business.id,
    ),
    latestLinkToken(platformStore, business.id),
    serviceTokenState(platformStore, business.id),
    getLimits(platformStore, business.id),
    localUsage({ platformStore, businessId: business.id }),
    platformStore.all(
      `SELECT id, toolkit_slug, tool_slug, status, actor_type, error_message, duration_ms, created_at
         FROM composio_executions WHERE business_id = ?
        ORDER BY created_at DESC LIMIT 12`,
      business.id,
    ),
    platformStore.all(
      `SELECT id, kind, detail, created_at FROM composio_events
        WHERE business_id = ? ORDER BY created_at DESC LIMIT 12`,
      business.id,
    ),
  ]);
  return {
    business: { id: business.id, name: business.name, slug: business.slug, status: business.status },
    configured: composioConfigured(env),
    encryptionConfigured: encryptionConfigured(env),
    catalog: catalogView(env),
    connections: connections.map((row) => connectionView(row, env)),
    link: linkView(links),
    serviceToken: {
      configured: Boolean(service && !service.revoked_at),
      hint: service?.hint || "",
      createdAt: service?.created_at || null,
    },
    limits,
    usage,
    executions: executions.map((row) => ({
      id: row.id,
      toolkit: row.toolkit_slug,
      tool: row.tool_slug,
      status: row.status,
      actorType: row.actor_type,
      error: row.error_message,
      durationMs: row.duration_ms,
      createdAt: row.created_at,
    })),
    events: events.map((row) => ({
      id: row.id,
      kind: row.kind,
      detail: row.detail,
      createdAt: row.created_at,
    })),
  };
}

export async function businessComposioOverview({ platformStore, env, businessId }) {
  const business = await platformStore.first(
    "SELECT id, name, slug, status FROM businesses WHERE id = ? LIMIT 1",
    businessId,
  );
  if (!business) throw new ComposioError("BUSINESS_NOT_FOUND", "Business not found.", 404);
  return businessOverview({ platformStore, env, business });
}

export async function publicComposioOverview({ platformStore, env, link }) {
  const business = await platformStore.first(
    "SELECT id, name, slug, status FROM businesses WHERE id = ? LIMIT 1",
    link.businessId,
  );
  if (!business) throw new ComposioError("BUSINESS_NOT_FOUND", "Business not found.", 404);
  const connections = await platformStore.all(
    "SELECT * FROM composio_connections WHERE business_id = ? ORDER BY toolkit_slug ASC",
    business.id,
  );
  return {
    business: { name: business.name, slug: business.slug },
    configured: composioConfigured(env),
    encryptionConfigured: encryptionConfigured(env),
    catalog: catalogView(env),
    connections: connections.map((row) => connectionView(row, env)),
    link: { expiresAt: link.expiresAt },
    googleOptional: true,
  };
}

export async function ownerComposioOverview({ platformStore, env }) {
  const businesses = await platformStore.all(
    `SELECT id, name, slug, status, created_at FROM businesses ORDER BY created_at DESC`,
  );
  const cache = await usageCache(platformStore);
  const localProject = await projectLocalUsage(platformStore);
  const recentFailures = await platformStore.all(
    `SELECT e.id, e.business_id, b.name AS business_name, e.toolkit_slug, e.tool_slug,
            e.status, e.error_code, e.error_message, e.created_at
       FROM composio_executions e
       LEFT JOIN businesses b ON b.id = e.business_id
      WHERE e.status IN ('failed', 'rate_limited')
      ORDER BY e.created_at DESC LIMIT 20`,
  );
  const rows = [];
  for (const business of businesses) {
    const [connections, link, service, limits, usage] = await Promise.all([
      platformStore.all(
        "SELECT * FROM composio_connections WHERE business_id = ? ORDER BY toolkit_slug ASC",
        business.id,
      ),
      latestLinkToken(platformStore, business.id),
      serviceTokenState(platformStore, business.id),
      getLimits(platformStore, business.id),
      localUsage({ platformStore, businessId: business.id }),
    ]);
    rows.push({
      business: { id: business.id, name: business.name, slug: business.slug, status: business.status },
      connections: connections.map((row) => connectionView(row, env)),
      link: linkView(link),
      serviceToken: { configured: Boolean(service && !service.revoked_at), hint: service?.hint || "" },
      limits,
      usage,
    });
  }
  const plan = String(env?.COMPOSIO_PLAN || "free").toLowerCase();
  return {
    configured: composioConfigured(env),
    encryptionConfigured: encryptionConfigured(env),
    catalog: catalogView(env),
    businesses: rows,
    project: {
      local: localProject,
      reported: cache,
      cacheFresh: cache ? Date.now() - new Date(cache.fetchedAt).getTime() < USAGE_CACHE_MS : false,
      limits: {
        plan,
        source: "configured assumption; the Composio API does not expose the plan",
        free: COMPOSIO_FREE_LIMITS,
        projectMonthlyToolLimit: projectLimit(env),
      },
    },
    recentFailures: recentFailures.map((row) => ({
      id: row.id,
      businessId: row.business_id,
      businessName: row.business_name || row.business_id,
      toolkit: row.toolkit_slug,
      tool: row.tool_slug,
      status: row.status,
      code: row.error_code,
      detail: row.error_message,
      createdAt: row.created_at,
    })),
    successRate: (() => {
      const total = localProject.toolCalls;
      return total ? Math.round(((total - localProject.failures) / total) * 1000) / 10 : null;
    })(),
  };
}

export async function ownerConnectionAction({
  platformStore,
  env,
  businessId,
  toolkit,
  action,
  testArgs,
}) {
  const business = await platformStore.first("SELECT id FROM businesses WHERE id = ? LIMIT 1", businessId);
  if (!business) throw new ComposioError("BUSINESS_NOT_FOUND", "Business not found.", 404);
  if (action === "check") {
    return checkComposioConnection({ platformStore, env, businessId, toolkit, test: true, testArgs });
  }
  if (action === "disconnect") {
    return disconnectComposioApp({ platformStore, env, businessId, toolkit });
  }
  throw new ComposioError("UNKNOWN_ACTION", "Use check or disconnect.", 404);
}

export async function publicConnectionAction({
  platformStore,
  env,
  link,
  toolkit,
  action,
  testArgs,
}) {
  if (action === "check") {
    return checkComposioConnection({
      platformStore,
      env,
      businessId: link.businessId,
      toolkit,
      test: true,
      testArgs,
    });
  }
  if (action === "disconnect") {
    return disconnectComposioApp({
      platformStore,
      env,
      businessId: link.businessId,
      toolkit,
    });
  }
  throw new ComposioError("UNKNOWN_ACTION", "Use check or disconnect.", 404);
}

export function composioErrorView(error) {
  return {
    code: error?.code || "COMPOSIO_ERROR",
    message: cleanText(error?.message || "The Composio request failed.", 300),
    ...(error?.detail ? { detail: error.detail } : {}),
    ...(error?.retryable ? { retryable: true } : {}),
  };
}

export function usageLimitsView(limits, usage) {
  const used = Number(usage?.toolCalls || 0);
  return {
    ...limits,
    used,
    remaining: Math.max(0, limits.monthlyToolLimit - used),
    percent: limits.monthlyToolLimit ? Math.min(100, Math.round((used / limits.monthlyToolLimit) * 100)) : 0,
  };
}
