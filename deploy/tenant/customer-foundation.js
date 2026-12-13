/* Customer onboarding and connection foundation for the first five customers.

   A customer is a real tenant row created by the platform owner. The customer
   never receives an owner session: a random link token is stored only as a
   SHA-256 hash, and every public read or write is scoped to the one business
   resolved from that hash. Integration credentials use the existing secret box.
   n8n workflow ids are verified against the shared read-only API before a map
   is stored. The safe test is synthetic and explicitly does not execute n8n. */

import {
  assertPlatformOwner,
  json,
  normalizeEmail,
  randomToken,
  readJson,
  requireCsrf,
  sha256,
  slugify,
  TenantError,
  validateEmail,
} from "./auth.js";
import { encryptionConfigured, openJson, sealJson } from "./crypto.js";
import { isPrivateHostname } from "./net.js";
import { notify, notifyPlatform } from "./push.js";
import { DEFAULT_BUSINESS_AGENTS } from "./store.js";

const LINK_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_TEXT = 500;
const TIMEOUT_MS = 10_000;

const PROVIDERS = Object.freeze({
  webhook: {
    label: "Outbound webhook",
    description: "Avenoris sends a signed request to your HTTPS endpoint after approval.",
    fields: [
      { key: "url", label: "HTTPS endpoint", required: true },
      { key: "secret", label: "Signing secret (optional)", secret: true, required: false },
    ],
  },
  custom_api: {
    label: "Custom API",
    description: "A read test checks the base URL with your bearer token.",
    fields: [
      { key: "baseUrl", label: "Base URL (https)", required: true },
      { key: "token", label: "Bearer token", secret: true, required: true },
    ],
  },
  email_forwarding: {
    label: "Email forwarding",
    description: "A forwarding address can be stored, but it stays unverified until a real forwarded message arrives.",
    fields: [{ key: "address", label: "Forwarding address", required: true }],
  },
  google_gmail_read: {
    label: "Gmail (read only)",
    description: "Optional. The Google OAuth app is not configured for customer links yet.",
    optional: true,
    fields: [],
  },
  google_calendar_read: {
    label: "Google Calendar (read only)",
    description: "Optional. The Google OAuth app is not configured for customer links yet.",
    optional: true,
    fields: [],
  },
  google_sheets: {
    label: "Google Sheets",
    description: "Optional. The Google OAuth app is not configured for customer links yet.",
    optional: true,
    fields: [],
  },
});

const PUBLIC_PROVIDERS = Object.freeze(["webhook", "custom_api", "email_forwarding"]);
const encoder = new TextEncoder();

async function hmacHex(secret, value) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(value)));
  return [...signature].map((byte) => byte.toString(16).padStart(2, "0")).join("");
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

function nowIso() {
  return new Date().toISOString();
}

function text(value, max = MAX_TEXT) {
  return String(value ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .trim()
    .slice(0, max);
}

function requiredText(value, label, min, max) {
  const clean = text(value, max);
  if (clean.length < min) {
    throw new TenantError("FIELD_REQUIRED", `Enter ${label}.`, 400);
  }
  return clean;
}

function httpsUrl(value, code = "URL_INVALID") {
  let url;
  try {
    url = new URL(String(value || "").trim());
  } catch {
    throw new TenantError(code, "Enter a valid HTTPS URL.", 400);
  }
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new TenantError(code, "Only HTTPS URLs without embedded credentials are accepted.", 400);
  }
  if (isPrivateHostname(url.hostname)) {
    throw new TenantError(code, "Private, loopback and metadata hosts are not allowed.", 400);
  }
  return url.toString();
}

function parseJson(value, fallback) {
  try {
    return JSON.parse(value ?? "");
  } catch {
    return fallback;
  }
}

function publicProviderCatalog() {
  return Object.entries(PROVIDERS).map(([id, provider]) => ({
    id,
    label: provider.label,
    description: provider.description,
    optional: Boolean(provider.optional),
    available: PUBLIC_PROVIDERS.includes(id),
    fields: provider.fields.map((field) => ({
      key: field.key,
      label: field.label,
      required: Boolean(field.required),
      secret: Boolean(field.secret),
    })),
  }));
}

function providerEntry(provider) {
  const entry = PROVIDERS[provider];
  if (!entry) throw new TenantError("UNKNOWN_INTEGRATION", "Unknown integration.", 404);
  return entry;
}

function linkState(row) {
  if (row.link_status === "revoked") return "revoked";
  if (row.link_status === "expired") return "expired";
  if (!row.link_hash) return "missing";
  if (row.link_expires_at && row.link_expires_at <= nowIso()) return "expired";
  return "active";
}

function ownerOrigin(request, env) {
  return String(env?.APP_ORIGIN || new URL(request.url).origin).replace(/\/+$/, "");
}

function connectionUrl(request, env, token) {
  return `${ownerOrigin(request, env)}/connect/#${token}`;
}

function linkView(request, env, row) {
  return {
    status: linkState(row),
    hint: row.link_hint || "",
    createdAt: row.link_created_at,
    rotatedAt: row.link_rotated_at,
    revokedAt: row.link_revoked_at,
    expiresAt: row.link_expires_at,
  };
}

function safeEndpoint(value) {
  try {
    const url = new URL(String(value || ""));
    return `${url.origin}${url.pathname}`;
  } catch {
    return "";
  }
}

function integrationView(row) {
  if (!row) return null;
  const config = parseJson(row.config_json, {});
  return {
    provider: row.provider,
    label: row.label,
    status: row.status,
    config: {
      ...(config.url ? { url: safeEndpoint(config.url) } : {}),
      ...(config.baseUrl ? { baseUrl: safeEndpoint(config.baseUrl) } : {}),
      ...(config.address ? { address: config.address } : {}),
    },
    lastTestAt: row.last_test_at || null,
    lastTestStatus: row.last_test_status ?? null,
    lastTestDetail: row.last_test_detail || "",
  };
}

function workflowView(row) {
  if (!row) return null;
  return {
    id: row.id,
    remoteId: row.remote_id,
    name: row.remote_name,
    active: Boolean(row.remote_active),
    mappedAt: row.mapped_at,
    lastVerifiedAt: row.last_verified_at,
  };
}

function automationView(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    status: row.status,
    testStatus: row.test_status,
    testDetail: row.test_detail || "",
    testedAt: row.tested_at || null,
    approvedAt: row.approved_at || null,
    rejectedReason: row.rejected_reason || null,
    enabledAt: row.enabled_at || null,
  };
}

async function rowsFor(platformStore, businessId) {
  const [integrations, workflow, automation] = await Promise.all([
    platformStore.all(
      "SELECT * FROM customer_integrations WHERE business_id = ? ORDER BY provider ASC",
      businessId,
    ),
    platformStore.first(
      "SELECT * FROM customer_workflow_maps WHERE business_id = ? ORDER BY mapped_at DESC LIMIT 1",
      businessId,
    ),
    platformStore.first(
      "SELECT * FROM customer_automations WHERE business_id = ? LIMIT 1",
      businessId,
    ),
  ]);
  return { integrations, workflow, automation };
}

function profileComplete(row) {
  return Boolean(row.contact_name && row.contact_email);
}

function progressFor(row, integrations, workflow, automation) {
  const verified = integrations.filter((item) => item.status === "verified");
  const testPassed = automation?.test_status === "passed" || row.onboarding_status === "ready" || row.onboarding_status === "approved";
  const approved = Boolean(row.approved_at) || row.onboarding_status === "approved";
  const steps = [
    {
      key: "profile",
      label: "Business profile",
      done: profileComplete(row),
      detail: profileComplete(row) ? `${row.contact_name} · ${row.contact_email}` : "Contact details are missing",
    },
    {
      key: "connection",
      label: "Integration test",
      done: verified.length > 0,
      detail: verified.length ? `${verified.length} verified` : "No verified connection yet",
    },
    {
      key: "workflow",
      label: "Workflow mapping",
      done: Boolean(workflow),
      detail: workflow ? workflow.remote_name : "Owner has not mapped a workflow",
    },
    {
      key: "test",
      label: "Safe test",
      done: testPassed,
      detail: testPassed ? "Synthetic validation passed" : "Synthetic validation has not passed",
    },
    {
      key: "approval",
      label: "Owner approval",
      done: approved,
      detail: approved ? "Approved by the account owner" : row.rejected_reason || "Waiting for the owner",
    },
  ];
  return {
    steps,
    completed: steps.filter((step) => step.done).length,
    total: steps.length,
    percent: Math.round((steps.filter((step) => step.done).length / steps.length) * 100),
  };
}

function customerOwnerView(row, detail, request, env) {
  return {
    id: row.business_id,
    name: row.name,
    slug: row.slug,
    industry: row.industry,
    workspaceStatus: row.workspace_status,
    contactName: row.contact_name,
    contactEmail: row.contact_email,
    contactPhone: row.contact_phone,
    website: row.website,
    automationGoal: row.automation_goal,
    notes: row.notes,
    createdAt: row.created_at,
    link: linkView(request, env, row),
    onboarding: {
      status: row.onboarding_status,
      progress: progressFor(row, detail.integrations, detail.workflow, detail.automation),
      approvedAt: row.approved_at || null,
      rejectedReason: row.rejected_reason || null,
    },
    integrations: detail.integrations.map(integrationView),
    workflow: workflowView(detail.workflow),
    automation: automationView(detail.automation),
    execution: {
      tokenConfigured: Boolean(row.execution_secret_enc),
      hint: row.execution_hint || "",
      url: `${ownerOrigin(request, env)}/api/public/customer-executions/${row.business_id}`,
    },
  };
}

function customerPublicView(row, detail) {
  return {
    customer: {
      name: row.name,
      industry: row.industry,
      contactName: row.contact_name,
      contactEmail: row.contact_email,
      contactPhone: row.contact_phone,
      website: row.website,
      automationGoal: row.automation_goal,
    },
    onboarding: {
      status: row.onboarding_status,
      progress: progressFor(row, detail.integrations, detail.workflow, detail.automation),
      approvedAt: row.approved_at || null,
      rejectedReason: row.rejected_reason || null,
    },
    integrations: detail.integrations.map(integrationView),
    workflow: detail.workflow ? { name: detail.workflow.remote_name, active: Boolean(detail.workflow.remote_active) } : null,
    automation: detail.automation
      ? {
          name: detail.automation.name,
          status: detail.automation.status,
          testStatus: detail.automation.test_status,
          enabled: detail.automation.status === "enabled",
        }
      : null,
    catalog: publicProviderCatalog(),
    link: { expiresAt: row.link_expires_at },
  };
}

async function loadCustomer(platformStore, businessId) {
  const row = await platformStore.first(
    `SELECT c.*, b.name, b.slug, b.industry, b.status AS workspace_status
       FROM customer_connections c
       JOIN businesses b ON b.id = c.business_id
      WHERE c.business_id = ? LIMIT 1`,
    businessId,
  );
  if (!row) throw new TenantError("CUSTOMER_NOT_FOUND", "Customer not found.", 404);
  return row;
}

async function refreshOnboardingStatus(platformStore, businessId, now) {
  const row = await loadCustomer(platformStore, businessId);
  const detail = await rowsFor(platformStore, businessId);
  let status = "invited";
  if (profileComplete(row)) status = "connections";
  if (detail.workflow || detail.integrations.some((item) => item.status === "verified")) status = "testing";
  if (detail.automation?.test_status === "passed") status = "ready";
  if (row.onboarding_status === "rejected") status = "rejected";
  if (row.approved_at || row.onboarding_status === "approved") status = "approved";
  if (row.onboarding_status !== status) {
    await platformStore.run(
      "UPDATE customer_connections SET onboarding_status = ?, updated_at = ? WHERE business_id = ?",
      status,
      now,
      businessId,
    );
  }
  return status;
}

async function addCustomerEvent(platformStore, businessId, kind, detail, now) {
  await platformStore.run(
    `INSERT INTO customer_events (id, business_id, kind, detail, created_at)
     VALUES (?, ?, ?, ?, ?)`,
    crypto.randomUUID(),
    businessId,
    kind,
    String(detail || "").slice(0, 500),
    now,
  );
}

async function auditCustomer(platformStore, userId, businessId, action, detail, now) {
  await platformStore.run(
    `INSERT INTO audit_log
       (id, actor_user_id, business_id, action, target_type, target_id, metadata_json, created_at)
     VALUES (?, ?, ?, ?, 'customer', ?, ?, ?)`,
    crypto.randomUUID(),
    userId,
    businessId,
    action,
    businessId,
    JSON.stringify(detail || {}),
    now,
  );
}

async function issueLink(platformStore, businessId, now) {
  const token = randomToken(32);
  const tokenHash = await sha256(token);
  const expiresAt = new Date(Date.now() + LINK_TTL_MS).toISOString();
  await platformStore.run(
    `UPDATE customer_connections
        SET link_hash = ?, link_hint = ?, link_status = 'active',
            link_created_at = ?, link_rotated_at = ?,
            link_revoked_at = NULL, link_expires_at = ?, updated_at = ?
      WHERE business_id = ?`,
    tokenHash,
    `••••${token.slice(-6)}`,
    now,
    now,
    expiresAt,
    now,
    businessId,
  );
  return { token, expiresAt };
}

async function findPublicCustomer(platformStore, request) {
  const token = String(request.headers.get("x-avenoris-connect") || "").trim();
  if (token.length < 20 || token.length > 200) {
    throw new TenantError("CONNECTION_LINK_INVALID", "This connection link is not valid.", 401);
  }
  const hash = await sha256(token);
  const row = await platformStore.first(
    `SELECT c.*, b.name, b.slug, b.industry, b.status AS workspace_status
       FROM customer_connections c
       JOIN businesses b ON b.id = c.business_id
      WHERE c.link_hash = ? LIMIT 1`,
    hash,
  );
  if (!row) throw new TenantError("CONNECTION_LINK_INVALID", "This connection link is not valid.", 401);
  if (row.link_status === "revoked") {
    throw new TenantError("CONNECTION_LINK_REVOKED", "This connection link was revoked.", 410);
  }
  if (row.link_status === "expired" || row.link_expires_at <= nowIso()) {
    await platformStore.run(
      "UPDATE customer_connections SET link_status = 'expired', updated_at = ? WHERE business_id = ?",
      nowIso(),
      row.business_id,
    );
    throw new TenantError("CONNECTION_LINK_EXPIRED", "This connection link has expired.", 410);
  }
  return row;
}

async function publicRateLimit(platformStore, key, max = 40) {
  const windowStart = Math.floor(Date.now() / 60_000) * 60_000;
  const result = await platformStore.rateLimitConsume({
    key: `customer-connect:${key}`,
    windowStart,
    max,
  });
  if (!result.allowed) {
    throw new TenantError("RATE_LIMITED", "Too many requests. Try again shortly.", 429);
  }
}

function requireConnectOrigin(request, env) {
  if (request.method === "GET" || request.method === "HEAD") return;
  const origin = request.headers.get("origin");
  const expected = ownerOrigin(request, env);
  if (!origin || origin !== expected) {
    throw new TenantError("ORIGIN_REJECTED", "This request must come from the Avenoris connection page.", 403);
  }
}

async function testCredentials(provider, credentials) {
  const now = nowIso();
  if (provider === "webhook") {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await fetch(credentials.url, {
        method: "HEAD",
        redirect: "manual",
        signal: controller.signal,
        headers: { "user-agent": "Avenoris-connection-test/1.0" },
      });
      return {
        verified: response.ok,
        checkedAt: now,
        status: response.status,
        detail: response.ok
          ? `Endpoint answered HTTP ${response.status}.`
          : `Endpoint answered HTTP ${response.status}.`,
      };
    } catch (error) {
      return {
        verified: false,
        checkedAt: now,
        status: null,
        detail: error?.name === "AbortError" ? "The endpoint timed out." : "The endpoint could not be reached.",
      };
    } finally {
      clearTimeout(timer);
    }
  }
  if (provider === "custom_api") {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await fetch(credentials.baseUrl, {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          authorization: `Bearer ${credentials.token}`,
          accept: "application/json",
          "user-agent": "Avenoris-connection-test/1.0",
        },
      });
      return {
        verified: response.ok,
        checkedAt: now,
        status: response.status,
        detail: response.ok ? "The API answered with this token." : `The API answered HTTP ${response.status}.`,
      };
    } catch (error) {
      return {
        verified: false,
        checkedAt: now,
        status: null,
        detail: error?.name === "AbortError" ? "The API timed out." : "The API could not be reached.",
      };
    } finally {
      clearTimeout(timer);
    }
  }
  return {
    verified: false,
    checkedAt: now,
    status: null,
    detail: "Saved. Email forwarding becomes verified only when a forwarded message arrives.",
  };
}

function cleanCredentials(provider, body, existing = {}) {
  const entry = providerEntry(provider);
  const clean = {};
  for (const field of entry.fields) {
    const supplied = typeof body?.[field.key] === "string" ? body[field.key].trim() : "";
    if (supplied) {
      clean[field.key] = supplied;
    } else if (existing[field.key]) {
      clean[field.key] = existing[field.key];
    } else if (field.required) {
      throw new TenantError("FIELD_REQUIRED", `${field.label} is required.`, 400, {
        field: field.key,
      });
    }
  }
  if (provider === "webhook") clean.url = httpsUrl(clean.url);
  if (provider === "custom_api") clean.baseUrl = httpsUrl(clean.baseUrl);
  if (provider === "email_forwarding") {
    const address = normalizeEmail(clean.address);
    if (!validateEmail(address)) {
      throw new TenantError("EMAIL_INVALID", "Enter a valid forwarding email address.", 400);
    }
    clean.address = address;
  }
  return clean;
}

function integrationConfig(provider, credentials) {
  if (provider === "webhook") return { url: credentials.url };
  if (provider === "custom_api") return { baseUrl: credentials.baseUrl };
  return { address: credentials.address };
}

async function saveIntegration(platformStore, env, row, provider, body, now) {
  if (!PUBLIC_PROVIDERS.includes(provider)) {
    throw new TenantError(
      "GOOGLE_OPTIONAL",
      "Google is optional and is not available from this connection page yet. Use a webhook or API connection.",
      409,
    );
  }
  if (!encryptionConfigured(env)) {
    throw new TenantError(
      "ENCRYPTION_KEY_MISSING",
      "Connection encryption is not configured on the server.",
      503,
    );
  }
  const entry = providerEntry(provider);
  const current = await platformStore.first(
    "SELECT * FROM customer_integrations WHERE business_id = ? AND provider = ? LIMIT 1",
    row.business_id,
    provider,
  );
  let existing = {};
  if (current?.credentials_enc) {
    try {
      existing = await openJson(env, current.credentials_enc);
    } catch {
      existing = {};
    }
  }
  const credentials = cleanCredentials(provider, body, existing);
  let signingSecret = null;
  if (provider === "webhook" && !credentials.secret) {
    signingSecret = randomToken(24);
    credentials.secret = signingSecret;
  }
  const tested = await testCredentials(provider, credentials);
  const status = tested.verified
    ? "verified"
    : provider === "email_forwarding"
      ? "configured"
      : "failed";
  const id = current?.id || crypto.randomUUID();
  await platformStore.run(
    `INSERT INTO customer_integrations
       (id, business_id, provider, label, config_json, credentials_enc, status,
        last_test_at, last_test_status, last_test_detail, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(business_id, provider) DO UPDATE SET
       config_json = excluded.config_json,
       credentials_enc = excluded.credentials_enc,
       status = excluded.status,
       last_test_at = excluded.last_test_at,
       last_test_status = excluded.last_test_status,
       last_test_detail = excluded.last_test_detail,
       updated_at = excluded.updated_at`,
    id,
    row.business_id,
    provider,
    entry.label,
    JSON.stringify(integrationConfig(provider, credentials)),
    await sealJson(env, credentials),
    status,
    tested.checkedAt,
    tested.status,
    tested.detail,
    now,
    now,
  );
  await addCustomerEvent(
    platformStore,
    row.business_id,
    "integration.tested",
    `${entry.label}: ${tested.detail}`,
    now,
  );
  await refreshOnboardingStatus(platformStore, row.business_id, now);
  const saved = await platformStore.first(
    "SELECT * FROM customer_integrations WHERE business_id = ? AND provider = ? LIMIT 1",
    row.business_id,
    provider,
  );
  return { integration: integrationView(saved), signingSecret };
}

async function retestIntegration(platformStore, env, row, provider, now) {
  const current = await platformStore.first(
    "SELECT * FROM customer_integrations WHERE business_id = ? AND provider = ? LIMIT 1",
    row.business_id,
    provider,
  );
  if (!current?.credentials_enc) {
    throw new TenantError("INTEGRATION_NOT_CONFIGURED", "Add this connection before testing it.", 409);
  }
  const credentials = await openJson(env, current.credentials_enc);
  const tested = await testCredentials(provider, credentials);
  const status = tested.verified ? "verified" : provider === "email_forwarding" ? "configured" : "failed";
  await platformStore.run(
    `UPDATE customer_integrations
        SET status = ?, last_test_at = ?, last_test_status = ?, last_test_detail = ?, updated_at = ?
      WHERE business_id = ? AND provider = ?`,
    status,
    tested.checkedAt,
    tested.status,
    tested.detail,
    now,
    row.business_id,
    provider,
  );
  await addCustomerEvent(
    platformStore,
    row.business_id,
    "integration.tested",
    `${current.label}: ${tested.detail}`,
    now,
  );
  await refreshOnboardingStatus(platformStore, row.business_id, now);
  return integrationView(
    await platformStore.first(
      "SELECT * FROM customer_integrations WHERE business_id = ? AND provider = ? LIMIT 1",
      row.business_id,
      provider,
    ),
  );
}

/* -------------------------------------------------------------- n8n reads */

function n8nConfig(env) {
  const baseUrl = String(env?.N8N_BASE_URL || "").trim().replace(/\/+$/, "");
  const apiKey = String(env?.N8N_API_KEY || "").trim();
  return { baseUrl, apiKey, configured: Boolean(baseUrl && apiKey) };
}

async function n8nGet(env, path) {
  const config = n8nConfig(env);
  if (!config.configured) {
    throw new TenantError(
      "N8N_NOT_CONFIGURED",
      "The shared n8n API is not configured on the server. Add N8N_BASE_URL and N8N_API_KEY.",
      503,
    );
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(`${config.baseUrl}/api/v1${path}`, {
      headers: {
        "X-N8N-API-KEY": config.apiKey,
        accept: "application/json",
        "user-agent": "Avenoris-customer-foundation/1.0",
      },
      signal: controller.signal,
    });
    const raw = await response.text();
    let data = null;
    try {
      data = raw ? JSON.parse(raw) : null;
    } catch {
      data = null;
    }
    if (response.status === 401 || response.status === 403) {
      throw new TenantError("N8N_AUTH_FAILED", "n8n rejected the shared API key.", 502);
    }
    if (response.status === 404) {
      throw new TenantError("N8N_WORKFLOW_NOT_FOUND", "n8n did not find this workflow.", 404);
    }
    if (!response.ok) {
      throw new TenantError("N8N_READ_FAILED", `n8n answered HTTP ${response.status}.`, 502);
    }
    return data;
  } catch (error) {
    if (error instanceof TenantError) throw error;
    throw new TenantError(
      "N8N_UNREACHABLE",
      error?.name === "AbortError" ? "n8n did not respond in time." : "n8n could not be reached.",
      502,
    );
  } finally {
    clearTimeout(timer);
  }
}

async function listRemoteWorkflows(env) {
  const data = await n8nGet(env, "/workflows?limit=100");
  const rows = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : [];
  return rows.map((workflow) => ({
    id: String(workflow.id || ""),
    name: String(workflow.name || "Untitled workflow").slice(0, 160),
    active: Boolean(workflow.active),
    updatedAt: workflow.updatedAt || null,
  })).filter((workflow) => workflow.id);
}

async function getRemoteWorkflow(env, remoteId) {
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(remoteId)) {
    throw new TenantError("N8N_WORKFLOW_INVALID", "Choose a valid n8n workflow.", 400);
  }
  const workflow = await n8nGet(env, `/workflows/${encodeURIComponent(remoteId)}`);
  if (!workflow?.id) throw new TenantError("N8N_WORKFLOW_NOT_FOUND", "n8n did not find this workflow.", 404);
  return {
    id: String(workflow.id),
    name: String(workflow.name || "Untitled workflow").slice(0, 160),
    active: Boolean(workflow.active),
  };
}

/* ------------------------------------------------------------- owner API */

export async function handleOwnerCustomerRequest({
  request,
  env,
  platformStore,
  context,
  store,
  now = nowIso(),
}) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (!path.startsWith("/api/owner/customers")) return null;
  assertPlatformOwner(context.user);
  const method = request.method;
  const origin = ownerOrigin(request, env);

  if (method === "POST" || method === "PATCH" || method === "DELETE") {
    requireCsrf(request, context.session);
  }

  if (path === "/api/owner/customers" && method === "GET") {
    const rows = await platformStore.all(
      `SELECT c.*, b.name, b.slug, b.industry, b.status AS workspace_status
         FROM customer_connections c
         JOIN businesses b ON b.id = c.business_id
        ORDER BY c.created_at DESC LIMIT 100`,
    );
    const customers = [];
    for (const row of rows) {
      const detail = await rowsFor(platformStore, row.business_id);
      customers.push(customerOwnerView(row, detail, request, env));
    }
    return json({
      ok: true,
      customers,
      total: customers.length,
      requirements: {
        encryptionConfigured: encryptionConfigured(env),
        n8nConfigured: n8nConfig(env).configured,
        googleConfigured: false,
      },
      providers: publicProviderCatalog(),
    });
  }

  if (path === "/api/owner/customers" && method === "POST") {
    const body = await readJson(request, 16 * 1024);
    const companyName = requiredText(body.companyName, "the company name", 2, 100);
    const contactName = requiredText(body.contactName, "the contact name", 2, 80);
    const email = normalizeEmail(body.email);
    if (!validateEmail(email)) {
      throw new TenantError("EMAIL_INVALID", "Enter a valid contact email.", 400);
    }
    const industry = text(body.industry, 80) || "Other";
    const website = body.website ? httpsUrl(body.website, "WEBSITE_INVALID") : "";
    const automationGoal = text(body.automationGoal, 800);
    const notes = text(body.notes, 1500);
    const businessId = crypto.randomUUID();
    const slug = `${slugify(companyName).slice(0, 48) || "customer"}-${businessId.slice(0, 8)}`;
    const token = randomToken(32);
    const tokenHash = await sha256(token);
    const expiresAt = new Date(Date.now() + LINK_TTL_MS).toISOString();
    const agentIds = DEFAULT_BUSINESS_AGENTS.map(() => crypto.randomUUID());
    const statements = [
      platformStore.db.prepare(
        `INSERT INTO businesses
           (id, name, slug, industry, status, profile_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'onboarding', ?, ?, ?)`,
      ).bind(
        businessId,
        companyName,
        slug,
        industry,
        JSON.stringify({ website, source: "owner_customer" }),
        now,
        now,
      ),
      ...DEFAULT_BUSINESS_AGENTS.map(([key, name], index) =>
        platformStore.db.prepare(
          `INSERT INTO agents (id, business_id, agent_key, name, enabled, config_json, created_at)
           VALUES (?, ?, ?, ?, 1, '{}', ?)`,
        ).bind(agentIds[index], businessId, key, name, now),
      ),
      platformStore.db.prepare(
        `INSERT INTO customer_connections
           (business_id, contact_name, contact_email, contact_phone, website,
            automation_goal, notes, onboarding_status, link_hash, link_hint,
            link_status, link_created_at, link_expires_at, created_by,
            created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'invited', ?, ?, 'active', ?, ?, ?, ?, ?)`,
      ).bind(
        businessId,
        contactName,
        email,
        text(body.phone, 40),
        website,
        automationGoal,
        notes,
        tokenHash,
        `••••${token.slice(-6)}`,
        now,
        expiresAt,
        context.user.id,
        now,
        now,
      ),
    ];
    await platformStore.db.batch(statements);
    await auditCustomer(platformStore, context.user.id, businessId, "platform.customer_created", {
      companyName,
      contactEmail: email,
    }, now);
    const row = await loadCustomer(platformStore, businessId);
    const detail = await rowsFor(platformStore, businessId);
    return json(
      {
        ok: true,
        customer: customerOwnerView(row, detail, request, env),
        onboardingUrl: connectionUrl(request, env, token),
        linkExpiresAt: expiresAt,
        note: "The link is shown once. It is stored only as a hash.",
      },
      201,
    );
  }

  const singleMatch = /^\/api\/owner\/customers\/([A-Za-z0-9-]{1,64})$/.exec(path);
  if (singleMatch && method === "GET") {
    const row = await loadCustomer(platformStore, singleMatch[1]);
    const detail = await rowsFor(platformStore, row.business_id);
    const [tests, jobs, events] = await Promise.all([
      platformStore.all(
        "SELECT * FROM customer_test_runs WHERE business_id = ? ORDER BY created_at DESC LIMIT 5",
        row.business_id,
      ),
      platformStore.all(
        "SELECT id, event_id, status, created_at FROM customer_jobs WHERE business_id = ? ORDER BY created_at DESC LIMIT 10",
        row.business_id,
      ),
      platformStore.all(
        "SELECT kind, detail, created_at FROM customer_events WHERE business_id = ? ORDER BY created_at DESC LIMIT 12",
        row.business_id,
      ),
    ]);
    return json({
      ok: true,
      customer: customerOwnerView(row, detail, request, env),
      tests: tests.map((test) => ({
        id: test.id,
        status: test.status,
        checks: parseJson(test.checks_json, []),
        output: parseJson(test.output_json, {}),
        createdAt: test.created_at,
      })),
      jobs,
      events,
      executions: (await platformStore.all(
        "SELECT remote_execution_id, remote_workflow_id, status, error, received_at FROM customer_execution_events WHERE business_id = ? ORDER BY received_at DESC LIMIT 10",
        row.business_id,
      )).map((event) => ({
        remoteExecutionId: event.remote_execution_id,
        remoteWorkflowId: event.remote_workflow_id,
        status: event.status,
        error: event.error || null,
        receivedAt: event.received_at,
      })),
      requirements: {
        encryptionConfigured: encryptionConfigured(env),
        n8nConfigured: n8nConfig(env).configured,
        googleConfigured: false,
      },
      providers: publicProviderCatalog(),
    });
  }

  if (singleMatch && method === "DELETE") {
    const row = await loadCustomer(platformStore, singleMatch[1]);
    const body = await readJson(request, 4096);
    const confirmName = text(body.confirmName, 100);
    if (confirmName !== row.name) {
      throw new TenantError("CONFIRMATION_REQUIRED", "Type the exact company name to delete this customer.", 400);
    }
    const members = await platformStore.first(
      "SELECT COUNT(*) AS count FROM business_memberships WHERE business_id = ? AND status = 'active'",
      row.business_id,
    );
    if (Number(members?.count || 0) > 0) {
      throw new TenantError(
        "CUSTOMER_HAS_ACCOUNT",
        "This customer has a signed-in account. Remove the account through the workspace controls instead.",
        409,
      );
    }
    await platformStore.run(
      "UPDATE customer_connections SET link_status = 'revoked', link_revoked_at = ?, updated_at = ? WHERE business_id = ?",
      now,
      now,
      row.business_id,
    );
    await platformStore.run(
      "UPDATE customer_integrations SET credentials_enc = NULL, status = 'disconnected', updated_at = ? WHERE business_id = ?",
      now,
      row.business_id,
    );
    await auditCustomer(platformStore, context.user.id, null, "platform.customer_deleted", {
      businessId: row.business_id,
      companyName: row.name,
    }, now);
    await platformStore.run("DELETE FROM businesses WHERE id = ?", row.business_id);
    return json({ ok: true, deleted: true, businessId: row.business_id });
  }

  const linkMatch = /^\/api\/owner\/customers\/([A-Za-z0-9-]{1,64})\/link$/.exec(path);
  if (linkMatch && method === "POST") {
    const row = await loadCustomer(platformStore, linkMatch[1]);
    const issued = await issueLink(platformStore, row.business_id, now);
    await addCustomerEvent(platformStore, row.business_id, "link.regenerated", "A new onboarding link was issued.", now);
    await auditCustomer(platformStore, context.user.id, row.business_id, "platform.customer_link_rotated", {}, now);
    return json({
      ok: true,
      onboardingUrl: connectionUrl(request, env, issued.token),
      expiresAt: issued.expiresAt,
      note: "The previous link no longer works. This URL is shown once.",
    });
  }
  if (linkMatch && method === "DELETE") {
    const row = await loadCustomer(platformStore, linkMatch[1]);
    await platformStore.run(
      `UPDATE customer_connections SET link_status = 'revoked', link_revoked_at = ?, updated_at = ?
        WHERE business_id = ?`,
      now,
      now,
      row.business_id,
    );
    await addCustomerEvent(platformStore, row.business_id, "link.revoked", "The onboarding link was revoked.", now);
    await auditCustomer(platformStore, context.user.id, row.business_id, "platform.customer_link_revoked", {}, now);
    return json({ ok: true, status: "revoked" });
  }

  const executionTokenMatch = /^\/api\/owner\/customers\/([A-Za-z0-9-]{1,64})\/execution-token$/.exec(path);
  if (executionTokenMatch && method === "POST") {
    const row = await loadCustomer(platformStore, executionTokenMatch[1]);
    if (!encryptionConfigured(env)) {
      throw new TenantError("ENCRYPTION_KEY_MISSING", "Connection encryption is not configured on the server.", 503);
    }
    const secret = randomToken(32);
    await platformStore.run(
      `UPDATE customer_connections
          SET execution_secret_enc = ?, execution_hint = ?, updated_at = ?
        WHERE business_id = ?`,
      await sealJson(env, { secret }),
      `••••${secret.slice(-6)}`,
      now,
      row.business_id,
    );
    await addCustomerEvent(platformStore, row.business_id, "execution.token_issued", "A new n8n execution token was issued.", now);
    return json({
      ok: true,
      url: `${origin}/api/public/customer-executions/${row.business_id}`,
      secret,
      header: "x-avenoris-signature",
      timestampHeader: "x-avenoris-timestamp",
      note: "Copy this secret now. n8n must send an HMAC-SHA256 signature over '<timestamp>.<body>'.",
    }, 201);
  }

  const credentialsMatch = /^\/api\/owner\/customers\/([A-Za-z0-9-]{1,64})\/credentials$/.exec(path);
  if (credentialsMatch && method === "DELETE") {
    const row = await loadCustomer(platformStore, credentialsMatch[1]);
    await platformStore.run(
      "UPDATE customer_integrations SET credentials_enc = NULL, status = 'disconnected', updated_at = ? WHERE business_id = ?",
      now,
      row.business_id,
    );
    await addCustomerEvent(platformStore, row.business_id, "credentials.revoked", "Stored credentials were deleted.", now);
    await notify({
      platformStore,
      env,
      businessId: row.business_id,
      category: "integration_disconnected",
      dedupeKey: `credentials:${now}`,
      title: "Avenoris — Connection removed",
      body: "A stored connection was removed. Open Integrations to reconnect it.",
      url: "/os/#integrations",
      severity: "warning",
      audience: "business",
    }).catch(() => null);
    return json({ ok: true, revoked: true });
  }

  const remoteListMatch = /^\/api\/owner\/customers\/([A-Za-z0-9-]{1,64})\/n8n-workflows$/.exec(path);
  if (remoteListMatch && method === "GET") {
    await loadCustomer(platformStore, remoteListMatch[1]);
    return json({ ok: true, workflows: await listRemoteWorkflows(env), ...n8nConfig(env) });
  }

  const workflowMatch = /^\/api\/owner\/customers\/([A-Za-z0-9-]{1,64})\/workflow$/.exec(path);
  if (workflowMatch && method === "POST") {
    const row = await loadCustomer(platformStore, workflowMatch[1]);
    const body = await readJson(request, 4096);
    const remote = await getRemoteWorkflow(env, text(body.remoteId, 80));
    const mapId = crypto.randomUUID();
    await platformStore.run("DELETE FROM customer_workflow_maps WHERE business_id = ?", row.business_id);
    await platformStore.run(
      `INSERT INTO customer_workflow_maps
         (id, business_id, remote_id, remote_name, remote_active, mapped_by, mapped_at, last_verified_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      mapId,
      row.business_id,
      remote.id,
      remote.name,
      remote.active ? 1 : 0,
      context.user.id,
      now,
      now,
    );
    const existing = await platformStore.first(
      "SELECT * FROM customer_automations WHERE business_id = ? LIMIT 1",
      row.business_id,
    );
    if (existing) {
      await platformStore.run(
        `UPDATE customer_automations
            SET workflow_map_id = ?, name = ?, status = 'draft', test_status = 'not_run',
                test_detail = '', tested_at = NULL, approved_by = NULL, approved_at = NULL,
                rejected_reason = NULL, enabled_at = NULL, updated_at = ?
          WHERE business_id = ?`,
        mapId,
        `${row.name} · ${remote.name}`.slice(0, 160),
        now,
        row.business_id,
      );
    } else {
      await platformStore.run(
        `INSERT INTO customer_automations
           (id, business_id, workflow_map_id, name, status, test_status, test_detail,
            created_at, updated_at)
         VALUES (?, ?, ?, ?, 'draft', 'not_run', '', ?, ?)`,
        crypto.randomUUID(),
        row.business_id,
        mapId,
        `${row.name} · ${remote.name}`.slice(0, 160),
        now,
        now,
      );
    }
    await addCustomerEvent(platformStore, row.business_id, "workflow.mapped", `${remote.name} verified in n8n.`, now);
    await auditCustomer(platformStore, context.user.id, row.business_id, "platform.customer_workflow_mapped", {
      remoteId: remote.id,
      remoteName: remote.name,
    }, now);
    await refreshOnboardingStatus(platformStore, row.business_id, now);
    return json({ ok: true, workflow: remote });
  }

  const testMatch = /^\/api\/owner\/customers\/([A-Za-z0-9-]{1,64})\/test$/.exec(path);
  if (testMatch && method === "POST") {
    const row = await loadCustomer(platformStore, testMatch[1]);
    const detail = await rowsFor(platformStore, row.business_id);
    if (!detail.workflow) {
      throw new TenantError("WORKFLOW_NOT_MAPPED", "Map and verify an n8n workflow before the safe test.", 409);
    }
    const verified = detail.integrations.filter((item) => item.status === "verified");
    const checks = [
      { key: "profile", label: "Business profile complete", ok: profileComplete(row) },
      { key: "integration", label: "At least one verified integration", ok: verified.length > 0 },
      { key: "workflow", label: "Workflow mapped to this customer", ok: true },
      { key: "workflow_active", label: "Mapped workflow is active in n8n", ok: Boolean(detail.workflow.remote_active) },
      { key: "synthetic", label: "Synthetic test payload prepared", ok: true },
    ];
    const passed = checks.every((check) => check.ok);
    const output = {
      mode: "synthetic_validation",
      externalAction: false,
      n8nExecution: "not_triggered",
      sample: {
        customerId: row.business_id,
        event: "synthetic.onboarding.test",
        synthetic: true,
      },
      passed,
    };
    const detailText = passed
      ? "Synthetic validation passed. No n8n workflow was executed and no external message was sent."
      : checks.filter((check) => !check.ok).map((check) => check.label).join("; ");
    await platformStore.run(
      `INSERT INTO customer_test_runs
         (id, business_id, automation_id, status, checks_json, output_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      crypto.randomUUID(),
      row.business_id,
      detail.automation?.id || null,
      passed ? "passed" : "failed",
      JSON.stringify(checks),
      JSON.stringify(output),
      now,
    );
    if (detail.automation) {
      await platformStore.run(
        `UPDATE customer_automations
            SET test_status = ?, test_detail = ?, tested_at = ?,
                status = ?, approved_at = NULL, approved_by = NULL, enabled_at = NULL,
                rejected_reason = NULL, updated_at = ?
          WHERE business_id = ?`,
        passed ? "passed" : "failed",
        detailText,
        now,
        passed ? "ready_for_approval" : "draft",
        now,
        row.business_id,
      );
    }
    await addCustomerEvent(
      platformStore,
      row.business_id,
      passed ? "test.passed" : "test.failed",
      detailText,
      now,
    );
    await refreshOnboardingStatus(platformStore, row.business_id, now);
    return json({
      ok: true,
      status: passed ? "passed" : "failed",
      checks,
      output,
      detail: detailText,
    });
  }

  const approvalMatch = /^\/api\/owner\/customers\/([A-Za-z0-9-]{1,64})\/approval$/.exec(path);
  if (approvalMatch && method === "POST") {
    const row = await loadCustomer(platformStore, approvalMatch[1]);
    const body = await readJson(request, 4096);
    const decision = body.decision === "approve" ? "approve" : body.decision === "reject" ? "reject" : "";
    if (!decision) throw new TenantError("DECISION_REQUIRED", "Choose approve or reject.", 400);
    const detail = await rowsFor(platformStore, row.business_id);
    if (!detail.automation) {
      throw new TenantError("AUTOMATION_NOT_CONFIGURED", "No customer automation is configured.", 409);
    }
    if (decision === "approve" && detail.automation.test_status !== "passed") {
      throw new TenantError("TEST_REQUIRED", "The synthetic test must pass before approval.", 409);
    }
    const reason = text(body.reason, 500);
    if (decision === "approve") {
      await platformStore.run(
        `UPDATE customer_automations
            SET status = 'approved', approved_by = ?, approved_at = ?, rejected_reason = NULL, updated_at = ?
          WHERE business_id = ?`,
        context.user.id,
        now,
        now,
        row.business_id,
      );
      await platformStore.run(
        `UPDATE customer_connections
            SET onboarding_status = 'approved', approved_by = ?, approved_at = ?, rejected_reason = NULL, updated_at = ?
          WHERE business_id = ?`,
        context.user.id,
        now,
        now,
        row.business_id,
      );
      await addCustomerEvent(platformStore, row.business_id, "approval.approved", "The owner approved the automation.", now);
    } else {
      await platformStore.run(
        `UPDATE customer_automations
            SET status = 'rejected', rejected_reason = ?, approved_by = NULL, approved_at = NULL, updated_at = ?
          WHERE business_id = ?`,
        reason || "Rejected by the owner.",
        now,
        row.business_id,
      );
      await platformStore.run(
        `UPDATE customer_connections
            SET onboarding_status = 'rejected', rejected_reason = ?, updated_at = ?
          WHERE business_id = ?`,
        reason || "Rejected by the owner.",
        now,
        row.business_id,
      );
      await addCustomerEvent(platformStore, row.business_id, "approval.rejected", reason || "Rejected by the owner.", now);
    }
    await auditCustomer(platformStore, context.user.id, row.business_id, `platform.customer_${decision}`, { reason }, now);
    return json({ ok: true, decision, status: decision === "approve" ? "approved" : "rejected" });
  }

  const enableMatch = /^\/api\/owner\/customers\/([A-Za-z0-9-]{1,64})\/enable$/.exec(path);
  if (enableMatch && method === "POST") {
    const row = await loadCustomer(platformStore, enableMatch[1]);
    const detail = await rowsFor(platformStore, row.business_id);
    if (!detail.automation || detail.automation.status !== "approved") {
      throw new TenantError("APPROVAL_REQUIRED", "Approve the automation before enabling it.", 409);
    }
    await platformStore.run(
      `UPDATE customer_automations
          SET status = 'enabled', enabled_at = ?, updated_at = ?
        WHERE business_id = ?`,
      now,
      now,
      row.business_id,
    );
    await addCustomerEvent(platformStore, row.business_id, "automation.enabled", "The approved automation was enabled.", now);
    return json({ ok: true, status: "enabled" });
  }

  return null;
}

/* ------------------------------------------------------------ public API */

export async function handlePublicCustomerRequest(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (!path.startsWith("/api/public/customer-connect")) return null;
  if (!env?.DB) {
    throw new TenantError("DATABASE_NOT_CONFIGURED", "No database is configured.", 503);
  }
  requireConnectOrigin(request, env);
  const platformStore = new (await import("./platform-store.js")).PlatformStore(env.DB);
  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  await publicRateLimit(platformStore, `${ip}`, 80);
  const row = await findPublicCustomer(platformStore, request);
  const now = nowIso();

  if (path === "/api/public/customer-connect" && request.method === "GET") {
    const detail = await rowsFor(platformStore, row.business_id);
    return json({ ok: true, ...customerPublicView(row, detail) });
  }

  if (path === "/api/public/customer-connect/profile" && request.method === "PATCH") {
    const body = await readJson(request, 16 * 1024);
    const companyName = body.companyName ? requiredText(body.companyName, "the company name", 2, 100) : row.name;
    const contactName = requiredText(body.contactName ?? row.contact_name, "the contact name", 2, 80);
    const email = normalizeEmail(body.email ?? row.contact_email);
    if (!validateEmail(email)) {
      throw new TenantError("EMAIL_INVALID", "Enter a valid contact email.", 400);
    }
    const website = body.website ? httpsUrl(body.website, "WEBSITE_INVALID") : row.website;
    const phone = body.phone !== undefined ? text(body.phone, 40) : row.contact_phone;
    const goal = body.automationGoal !== undefined ? text(body.automationGoal, 800) : row.automation_goal;
    if (companyName !== row.name) {
      await platformStore.run("UPDATE businesses SET name = ?, updated_at = ? WHERE id = ?", companyName, now, row.business_id);
    }
    await platformStore.run(
      `UPDATE customer_connections
          SET contact_name = ?, contact_email = ?, contact_phone = ?, website = ?,
              automation_goal = ?, updated_at = ?
        WHERE business_id = ?`,
      contactName,
      email,
      phone,
      website,
      goal,
      now,
      row.business_id,
    );
    await addCustomerEvent(platformStore, row.business_id, "profile.updated", "The customer updated the business profile.", now);
    await refreshOnboardingStatus(platformStore, row.business_id, now);
    const updated = await loadCustomer(platformStore, row.business_id);
    const detail = await rowsFor(platformStore, row.business_id);
    return json({ ok: true, ...customerPublicView(updated, detail) });
  }

  const integrationMatch = /^\/api\/public\/customer-connect\/integrations\/([a-z_]{2,40})(?:\/(test))?$/.exec(path);
  if (integrationMatch) {
    const provider = integrationMatch[1];
    const isTest = integrationMatch[2] === "test";
    if (request.method === "POST" && isTest) {
      const integration = await retestIntegration(platformStore, env, row, provider, now);
      return json({ ok: true, integration });
    }
    if (request.method === "POST" && !isTest) {
      const body = await readJson(request, 16 * 1024);
      const result = await saveIntegration(platformStore, env, row, provider, body, now);
      return json({ ok: true, ...result });
    }
    if (request.method === "DELETE" && !isTest) {
      const existing = await platformStore.first(
        "SELECT id FROM customer_integrations WHERE business_id = ? AND provider = ? LIMIT 1",
        row.business_id,
        provider,
      );
      if (existing) {
        await platformStore.run(
          `UPDATE customer_integrations
              SET credentials_enc = NULL, status = 'disconnected', updated_at = ?
            WHERE business_id = ? AND provider = ?`,
          now,
          row.business_id,
          provider,
        );
      }
      await addCustomerEvent(platformStore, row.business_id, "integration.disconnected", `${provider} disconnected.`, now);
      await notify({
        platformStore,
        env,
        businessId: row.business_id,
        category: "integration_disconnected",
        dedupeKey: `integration:${provider}:${now.slice(0, 10)}`,
        title: "Avenoris — Integration needs attention",
        body: "A connected service needs to be reconnected. Open Integrations to repair it.",
        url: "/os/#integrations",
        severity: "warning",
        audience: "business",
      }).catch(() => null);
      await notifyPlatform({
        platformStore,
        env,
        category: "integration_disconnected",
        dedupeKey: `integration:${provider}:${now.slice(0, 10)}`,
        title: "Avenoris — Integration needs attention",
        body: "A customer integration was disconnected. Open the Agency Center to inspect it.",
        url: "/os/#platform",
        severity: "warning",
        sourceBusinessId: row.business_id,
      }).catch(() => null);
      return json({ ok: true, provider, status: "disconnected" });
    }
  }

  if (path === "/api/public/customer-connect/test" && request.method === "POST") {
    /* A customer may request a re-read of their status, but only the owner can
       run and record the safe test and approval. */
    const detail = await rowsFor(platformStore, row.business_id);
    return json({ ok: true, customer: customerPublicView(row, detail) });
  }

  if (path === "/api/public/customer-connect/jobs" && request.method === "POST") {
    const body = await readJson(request, 32 * 1024);
    const eventId = text(body.eventId, 128);
    if (!eventId) throw new TenantError("EVENT_ID_REQUIRED", "An event id is required.", 400);
    const detail = await rowsFor(platformStore, row.business_id);
    if (!detail.automation || detail.automation.status !== "enabled") {
      throw new TenantError("AUTOMATION_NOT_ENABLED", "This automation is not enabled.", 409);
    }
    const payload = body.payload && typeof body.payload === "object" ? body.payload : {};
    const id = crypto.randomUUID();
    await platformStore.run(
      `INSERT OR IGNORE INTO customer_jobs
         (id, business_id, automation_id, event_id, payload_json, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'accepted', ?)`,
      id,
      row.business_id,
      detail.automation.id,
      eventId,
      JSON.stringify(payload).slice(0, 16_000),
      now,
    );
    const job = await platformStore.first(
      "SELECT id, status FROM customer_jobs WHERE business_id = ? AND automation_id = ? AND event_id = ? LIMIT 1",
      row.business_id,
      detail.automation.id,
      eventId,
    );
    const duplicate = job?.id !== id;
    return json(
      {
        ok: true,
        duplicate,
        job: { id: job?.id || id, status: job?.status || "accepted" },
        execution: "not_started",
        note: "The event was accepted once. n8n execution is not triggered by this foundation endpoint.",
      },
      202,
    );
  }

  return null;
}

/* Signed n8n execution reporter. n8n is server-to-server, so it cannot send
   the connection-page token. The path names the tenant, and the HMAC proves the
   sender holds that tenant's execution secret. The mapped workflow id must
   match, so one customer cannot report another customer's run. */
export async function handlePublicCustomerExecutionRequest(request, env) {
  const url = new URL(request.url);
  const match = /^\/api\/public\/customer-executions\/([A-Za-z0-9-]{1,64})$/.exec(url.pathname);
  if (!match) return null;
  if (request.method !== "POST") {
    return json({ ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Use POST." } }, 405, {
      allow: "POST",
    });
  }
  if (!env?.DB) {
    throw new TenantError("DATABASE_NOT_CONFIGURED", "No database is configured.", 503);
  }
  const { PlatformStore } = await import("./platform-store.js");
  const platformStore = new PlatformStore(env.DB);
  const businessId = match[1];
  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  const windowStart = Math.floor(Date.now() / 60_000) * 60_000;
  const limited = await platformStore.rateLimitConsume({
    key: `customer-execution:${ip}`,
    windowStart,
    max: 120,
  });
  if (!limited.allowed) {
    throw new TenantError("RATE_LIMITED", "Too many execution events.", 429);
  }
  const row = await platformStore.first(
    `SELECT c.*, b.name FROM customer_connections c
       JOIN businesses b ON b.id = c.business_id
      WHERE c.business_id = ? LIMIT 1`,
    businessId,
  );
  if (!row?.execution_secret_enc) {
    throw new TenantError("EXECUTION_TOKEN_MISSING", "No execution token is configured for this customer.", 409);
  }
  const contentLength = Number(request.headers.get("content-length") || 0);
  if (contentLength > 32 * 1024) {
    throw new TenantError("PAYLOAD_TOO_LARGE", "The event body is too large.", 413);
  }
  const rawBody = (await request.text()).slice(0, 32 * 1024);
  const timestamp = request.headers.get("x-avenoris-timestamp") || "";
  const signature = request.headers.get("x-avenoris-signature") || "";
  if (!timestamp || !signature) {
    throw new TenantError("SIGNATURE_REQUIRED", "A signed execution event is required.", 401);
  }
  const timestampMs = Number(timestamp);
  if (!Number.isFinite(timestampMs) || Math.abs(Date.now() - timestampMs) > 5 * 60 * 1000) {
    throw new TenantError("TIMESTAMP_INVALID", "The event timestamp is outside the allowed window.", 401);
  }
  const { secret } = await openJson(env, row.execution_secret_enc);
  const expected = await hmacHex(secret, `${timestamp}.${rawBody}`);
  if (!timingSafeEqual(expected, signature)) {
    throw new TenantError("SIGNATURE_INVALID", "The execution signature is invalid.", 401);
  }
  let body;
  try {
    body = JSON.parse(rawBody || "{}");
  } catch {
    throw new TenantError("INVALID_JSON", "The execution body is not valid JSON.", 400);
  }
  const remoteExecutionId = text(body.remoteExecutionId || body.executionId || body.id, 128);
  const workflowId = text(body.workflowId || body.remoteWorkflowId, 80);
  const status = ["running", "completed", "failed", "cancelled"].includes(body.status)
    ? body.status
    : "";
  if (!remoteExecutionId || !workflowId || !status) {
    throw new TenantError("EVENT_FIELDS_REQUIRED", "Send remoteExecutionId, workflowId and status.", 400);
  }
  if (body.businessId && text(body.businessId, 64) !== businessId) {
    throw new TenantError("TENANT_MISMATCH", "The tenant in the body does not match the path.", 403);
  }
  const mapping = await platformStore.first(
    "SELECT * FROM customer_workflow_maps WHERE business_id = ? ORDER BY mapped_at DESC LIMIT 1",
    businessId,
  );
  if (!mapping || mapping.remote_id !== workflowId) {
    throw new TenantError("WORKFLOW_MISMATCH", "This execution does not match the customer's mapped workflow.", 409);
  }
  const now = nowIso();
  const id = crypto.randomUUID();
  const error = status === "failed"
    ? text(body.error || body.message || "n8n reported a failure.", 500)
    : null;
  const inserted = await platformStore.run(
    `INSERT OR IGNORE INTO customer_execution_events
       (id, business_id, remote_execution_id, remote_workflow_id, status, error, received_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    id,
    businessId,
    remoteExecutionId,
    workflowId,
    status,
    error,
    now,
  );
  const isNew = Number(inserted?.meta?.changes || 0) === 1;
  const prior = isNew
    ? null
    : await platformStore.first(
        "SELECT id, status FROM customer_execution_events WHERE business_id = ? AND remote_execution_id = ? LIMIT 1",
        businessId,
        remoteExecutionId,
      );
  /* A final status must replace the first `running` row. No later report may
     rewrite a terminal row, including a delayed failure after completion. */
  const priorTerminal = Boolean(
    prior && ["completed", "failed", "cancelled"].includes(prior.status),
  );
  if (!isNew && prior && !priorTerminal) {
    await platformStore.run(
      `UPDATE customer_execution_events SET status = ?, error = ?, received_at = ?
        WHERE business_id = ? AND remote_execution_id = ?`,
      status,
      error,
      now,
      businessId,
      remoteExecutionId,
    );
  }
  const stored = await platformStore.first(
    "SELECT id, status, error FROM customer_execution_events WHERE business_id = ? AND remote_execution_id = ? LIMIT 1",
    businessId,
    remoteExecutionId,
  );
  if (status === "failed" && !priorTerminal && (isNew || prior?.status !== "failed")) {
    await addCustomerEvent(
      platformStore,
      businessId,
      "execution.failed",
      `n8n execution ${remoteExecutionId} failed: ${text(body.error || body.message || "unknown error", 300)}`,
      now,
    );
  }
  return json(
    {
      ok: true,
      duplicate: stored?.id !== id,
      execution: {
        id: stored?.id || id,
        remoteExecutionId,
        status: stored?.status || status,
        error: stored?.error || null,
      },
    },
    202,
  );
}

/* A small helper for tests and the owner API: it never exposes a token. */
export function customerProviderIds() {
  return PUBLIC_PROVIDERS.slice();
}
