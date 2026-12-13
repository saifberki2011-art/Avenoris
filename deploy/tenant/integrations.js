/* Integration architecture: catalog, OAuth 2.0 + PKCE, encrypted credentials,
   health checks, token refresh, disconnection and real provider actions.

   No connection is reported as working until a provider read succeeds. Without
   platform OAuth client credentials the start endpoint returns the exact
   callback URL to register instead of inventing a connection. */

import { TenantError, randomToken } from "./auth.js";
import { openJson, sealJson, encryptionConfigured } from "./crypto.js";
import { isPrivateHostname } from "./net.js";
import { notify, notifyPlatform } from "./push.js";

const TIMEOUT_MS = 12000;

export class IntegrationError extends Error {
  constructor(code, message, status = 400, detail = null) {
    super(message);
    this.name = "IntegrationError";
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
}

export const INTEGRATION_CATALOG = Object.freeze({
  /* Minimal read-only scopes for the first real automation test. They cannot
     send mail or change a calendar event, so a mistake cannot touch the account. */
  google_gmail_read: {
    id: "google_gmail_read",
    label: "Gmail (read only)",
    category: "Email",
    auth: "oauth2",
    oauthApp: "google",
    scopes: ["https://www.googleapis.com/auth/gmail.readonly"],
    capabilities: ["email.read"],
    docsUrl: "https://developers.google.com/gmail/api/auth/scopes",
    setup:
      "Use the same Google OAuth app. Enable the Gmail API and add https://www.googleapis.com/auth/gmail.readonly to the consent screen. No send scope is requested here.",
  },
  google_calendar_read: {
    id: "google_calendar_read",
    label: "Google Calendar (read only)",
    category: "Calendar",
    auth: "oauth2",
    oauthApp: "google",
    scopes: ["https://www.googleapis.com/auth/calendar.readonly"],
    capabilities: ["calendar.read"],
    docsUrl: "https://developers.google.com/calendar/api/auth",
    setup:
      "Use the same Google OAuth app. Enable the Google Calendar API and add https://www.googleapis.com/auth/calendar.readonly to the consent screen. No write scope is requested here.",
  },
  google_sheets_read: {
    id: "google_sheets_read",
    label: "Google Sheets (read only)",
    category: "Data",
    auth: "oauth2",
    oauthApp: "google",
    scopes: ["https://www.googleapis.com/auth/spreadsheets.readonly"],
    capabilities: ["sheets.read"],
    docsUrl: "https://developers.google.com/sheets/api/scopes",
    setup:
      "Use the same Google OAuth app. Enable the Google Sheets API and add https://www.googleapis.com/auth/spreadsheets.readonly. This connection can read a sheet and cannot change it.",
  },
  google_sheets_write: {
    id: "google_sheets_write",
    label: "Google Sheets (write)",
    category: "Data",
    auth: "oauth2",
    oauthApp: "google",
    scopes: ["https://www.googleapis.com/auth/spreadsheets"],
    capabilities: ["sheets.append"],
    docsUrl: "https://developers.google.com/sheets/api/scopes",
    setup:
      "Write access is separate. Add https://www.googleapis.com/auth/spreadsheets only when the customer approves append operations. Every append needs a second owner approval.",
  },
  google_calendar: {
    id: "google_calendar",
    label: "Google Calendar",
    category: "Calendar",
    auth: "oauth2",
    oauthApp: "google",
    scopes: [
      "https://www.googleapis.com/auth/calendar.events",
      "https://www.googleapis.com/auth/calendar.readonly",
    ],
    capabilities: ["calendar.read", "calendar.create"],
    docsUrl: "https://developers.google.com/calendar/api",
    setup:
      "Create an OAuth 2.0 Web application in Google Cloud, add the callback URL shown here, then set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.",
  },
  google_gmail: {
    id: "google_gmail",
    label: "Gmail",
    category: "Email",
    auth: "oauth2",
    oauthApp: "google",
    scopes: [
      "https://www.googleapis.com/auth/gmail.send",
      "https://www.googleapis.com/auth/gmail.readonly",
    ],
    capabilities: ["email.send", "email.read"],
    docsUrl: "https://developers.google.com/gmail/api",
    setup:
      "Reuse the Google OAuth app from Calendar, enable the Gmail API and add the gmail.send scope on the consent screen.",
  },
  email_resend: {
    id: "email_resend",
    label: "Resend (transactional email)",
    category: "Email",
    auth: "api_key",
    fields: [
      { key: "apiKey", label: "API key", secret: true, required: true },
      { key: "fromAddress", label: "Verified from address", required: true },
    ],
    capabilities: ["email.send"],
    docsUrl: "https://resend.com/docs",
    setup:
      "Create a Resend API key and verify a sending domain, then connect the key here. Keys are encrypted at rest.",
  },
  whatsapp_cloud: {
    id: "whatsapp_cloud",
    label: "WhatsApp Business Cloud API",
    category: "Messaging",
    auth: "api_key",
    fields: [
      { key: "accessToken", label: "System user access token", secret: true, required: true },
      { key: "phoneNumberId", label: "Phone number ID", required: true },
      { key: "verifyToken", label: "Webhook verify token", secret: true, required: false },
    ],
    capabilities: ["whatsapp.send"],
    docsUrl: "https://developers.facebook.com/docs/whatsapp/cloud-api",
    setup:
      "Create a Meta app with the WhatsApp product, add a system user token and the phone number ID. A template message is required outside the 24-hour window.",
  },
  hubspot: {
    id: "hubspot",
    label: "HubSpot CRM",
    category: "CRM",
    auth: "api_key",
    fields: [
      { key: "accessToken", label: "Private app access token", secret: true, required: true },
    ],
    capabilities: ["crm.upsert", "crm.read"],
    docsUrl: "https://developers.hubspot.com/docs/api/private-apps",
    setup:
      "Create a HubSpot private app with crm.objects.contacts read/write and copy its access token here.",
  },
  pipedrive: {
    id: "pipedrive",
    label: "Pipedrive",
    category: "CRM",
    auth: "api_key",
    fields: [{ key: "apiToken", label: "API token", secret: true, required: true }],
    capabilities: ["crm.upsert", "crm.read"],
    docsUrl: "https://developers.pipedrive.com/docs/api/v1",
    setup: "Copy the personal API token from Pipedrive settings and connect it here.",
  },
  custom_api: {
    id: "custom_api",
    label: "Custom API (bearer token)",
    category: "External API",
    auth: "api_key",
    fields: [
      { key: "baseUrl", label: "Base URL (https)", required: true },
      { key: "token", label: "Bearer token", secret: true, required: true },
    ],
    capabilities: ["http.request"],
    docsUrl: "",
    setup:
      "Point this at your own HTTPS API. Requests are approval-gated and limited to the configured host.",
  },
  webhook: {
    id: "webhook",
    label: "Outbound webhook",
    category: "Webhooks",
    auth: "webhook",
    fields: [
      { key: "url", label: "HTTPS endpoint", required: true },
      { key: "secret", label: "Signing secret", secret: true, required: true },
    ],
    capabilities: ["webhook.send"],
    docsUrl: "",
    setup:
      "Avenoris signs each request with HMAC-SHA256 in x-avenoris-signature. The endpoint must be HTTPS and is called only after approval.",
  },
});

export const INTEGRATION_IDS = Object.freeze(Object.keys(INTEGRATION_CATALOG));

const OAUTH_APPS = Object.freeze({
  google: {
    authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: "https://oauth2.googleapis.com/token",
    clientIdEnv: "GOOGLE_CLIENT_ID",
    clientSecretEnv: "GOOGLE_CLIENT_SECRET",
    extraAuthParams: { access_type: "offline", prompt: "consent" },
  },
  hubspot: {
    authorizeUrl: "https://app.hubspot.com/oauth/authorize",
    tokenUrl: "https://api.hubapi.com/oauth/v1/token",
    clientIdEnv: "HUBSPOT_CLIENT_ID",
    clientSecretEnv: "HUBSPOT_CLIENT_SECRET",
    extraAuthParams: {},
  },
});

function catalogEntry(provider) {
  const entry = INTEGRATION_CATALOG[provider];
  if (!entry) {
    throw new IntegrationError("UNKNOWN_INTEGRATION", "Unknown integration provider.", 404);
  }
  return entry;
}

export function integrationCallbackUrl(env) {
  const origin = String(env?.APP_ORIGIN || "").replace(/\/+$/, "");
  return origin ? `${origin}/api/integrations/callback` : "";
}

export function oauthAppConfig(env, appId) {
  const app = OAUTH_APPS[appId];
  if (!app) return { configured: false, missing: [appId] };
  const clientId = typeof env?.[app.clientIdEnv] === "string" ? env[app.clientIdEnv].trim() : "";
  const clientSecret =
    typeof env?.[app.clientSecretEnv] === "string" ? env[app.clientSecretEnv].trim() : "";
  return {
    ...app,
    clientId,
    clientSecret,
    configured: Boolean(clientId && clientSecret),
    missing: [app.clientIdEnv, app.clientSecretEnv].filter((name) => !env?.[name]),
  };
}

/* A customer-owned app is optional. When the tenant saved one, it wins over
   the server-wide app; otherwise the existing global flow is unchanged. */
async function tenantOAuthAppConfig({ platformStore, env, businessId, appId }) {
  const base = OAUTH_APPS[appId];
  if (!base || typeof platformStore?.getTenantOAuthApp !== "function") return null;
  const row = await platformStore.getTenantOAuthApp(businessId, appId);
  if (!row) return null;
  let stored;
  try {
    stored = await openJson(env, row.client_secret_enc);
  } catch {
    throw new IntegrationError(
      "OAUTH_TENANT_APP_UNREADABLE",
      "The customer-owned OAuth app secret cannot be decrypted with the current server key. Save it again.",
      409,
    );
  }
  const clientSecret = typeof stored?.clientSecret === "string" ? stored.clientSecret : "";
  if (!row.client_id || !clientSecret) {
    throw new IntegrationError(
      "OAUTH_TENANT_APP_INCOMPLETE",
      "The customer-owned OAuth app is incomplete. Save its client id and secret again.",
      409,
    );
  }
  return {
    ...base,
    clientId: row.client_id,
    clientSecret,
    configured: true,
    missing: [],
    source: "tenant",
  };
}

export async function resolveOAuthApp({ platformStore, env, businessId, appId }) {
  const tenantApp = await tenantOAuthAppConfig({
    platformStore,
    env,
    businessId,
    appId,
  });
  return tenantApp || oauthAppConfig(env, appId);
}

export function providerCatalogView(env, { tenantApps = {} } = {}) {
  return INTEGRATION_IDS.map((id) => {
    const entry = INTEGRATION_CATALOG[id];
    const oauth = entry.oauthApp ? oauthAppConfig(env, entry.oauthApp) : null;
    const tenantApp = entry.oauthApp ? tenantApps[entry.oauthApp] : null;
    const tenantConfigured = Boolean(tenantApp?.client_id && tenantApp?.client_secret_enc);
    return {
      id: entry.id,
      label: entry.label,
      category: entry.category,
      auth: entry.auth,
      scopes: entry.scopes || [],
      capabilities: entry.capabilities,
      fields: (entry.fields || []).map((field) => ({
        key: field.key,
        label: field.label,
        required: Boolean(field.required),
        secret: Boolean(field.secret),
      })),
      docsUrl: entry.docsUrl,
      setup: entry.setup,
      oauthConfigured: oauth ? tenantConfigured || oauth.configured : null,
      oauthMissing: tenantConfigured ? [] : oauth ? oauth.missing : [],
      oauthSource: tenantConfigured ? "tenant" : oauth?.configured ? "server" : "missing",
      callbackUrl: entry.auth === "oauth2" ? integrationCallbackUrl(env) : "",
    };
  });
}

function connectionView(row) {
  if (!row) return null;
  return {
    id: row.id,
    provider: row.provider,
    status: row.status,
    scopes: safeJson(row.scopes_json, []),
    connectedBy: row.connected_by,
    lastCheckedAt: row.last_checked_at,
    health: safeJson(row.health_json, {}),
    config: redactConfig(safeJson(row.config_json, {})),
    hasCredentials: Boolean(row.credentials_enc),
    updatedAt: row.updated_at,
  };
}

function safeJson(value, fallback) {
  try {
    return JSON.parse(value ?? "");
  } catch {
    return fallback;
  }
}

function redactConfig(config) {
  const copy = {};
  for (const [key, value] of Object.entries(config || {})) {
    if (/token|secret|key|password/i.test(key)) continue;
    copy[key] = value;
  }
  return copy;
}

export async function listIntegrationConnections({ platformStore, businessId }) {
  const rows = await platformStore.listIntegrations(businessId);
  return rows.map(connectionView);
}

export async function getIntegrationConnection({ platformStore, businessId, provider }) {
  const row = await platformStore.getIntegration(businessId, provider);
  return connectionView(row);
}

function base64url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

const OAUTH_COOKIE_PREFIX = "__Secure-avenoris_oauth_";
const OAUTH_COOKIE_PATH = "/api/integrations/callback";
const OAUTH_COOKIE_MAX_AGE = 600;
const SHEET_TEST_ID = /^[A-Za-z0-9_-]{20,120}$/;
const SHEET_TEST_RANGE = /^[A-Za-z0-9 _'!.:$-]{1,120}$/;

export function oauthStateCookieName(stateId) {
  return `${OAUTH_COOKIE_PREFIX}${String(stateId || "")}`;
}

export function oauthStateCookie(stateId, binding) {
  return `${oauthStateCookieName(stateId)}=${binding}; Path=${OAUTH_COOKIE_PATH}; Max-Age=${OAUTH_COOKIE_MAX_AGE}; HttpOnly; Secure; SameSite=Lax`;
}

export function clearOAuthStateCookie(stateId) {
  return `${oauthStateCookieName(stateId)}=; Path=${OAUTH_COOKIE_PATH}; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
}

function readCookie(request, name) {
  const raw = String(request?.headers?.get("cookie") || "");
  for (const part of raw.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    if (part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return "";
}

export function oauthStateBinding(request, stateId) {
  return readCookie(request, oauthStateCookieName(stateId));
}

async function sha256Hex(value) {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(value))),
  );
  return [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function constantTimeEqual(left, right) {
  const a = String(left || "");
  const b = String(right || "");
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) {
    difference |= a.charCodeAt(index) ^ b.charCodeAt(index);
  }
  return difference === 0;
}

async function auditIntegrationAction({
  platformStore,
  businessId,
  actorUserId,
  provider,
  action,
  metadata = {},
  now,
}) {
  if (!platformStore?.run || !businessId) return;
  try {
    await platformStore.run(
      `INSERT INTO audit_log (id, actor_user_id, business_id, action, target_type, target_id, metadata_json, created_at)
       VALUES (?, ?, ?, ?, 'integration', ?, ?, ?)`,
      crypto.randomUUID(),
      actorUserId || null,
      businessId,
      action,
      provider,
      JSON.stringify(metadata),
      now,
    );
  } catch {
    /* Audit failure must not expose or delete a credential. */
  }
}

function oauthFlowConfig(entry, input) {
  if (!entry.id.startsWith("google_sheets_")) return {};
  const testSpreadsheetId = String(input?.testSpreadsheetId || "").trim();
  const testRange = String(input?.testRange || "A1:B2").trim();
  if (!SHEET_TEST_ID.test(testSpreadsheetId)) {
    throw new IntegrationError(
      "SHEETS_TEST_SHEET_REQUIRED",
      "Add the id of a test spreadsheet before connecting Google Sheets.",
      400,
    );
  }
  if (!SHEET_TEST_RANGE.test(testRange)) {
    throw new IntegrationError("SHEETS_TEST_RANGE_INVALID", "Use a valid test range such as A1:B2.", 400);
  }
  return { testSpreadsheetId, testRange };
}

async function pkcePair() {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(48)));
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)),
  );
  return { verifier, challenge: base64url(digest) };
}

export async function beginOAuth({
  platformStore,
  env,
  businessId,
  userId,
  provider,
  config = {},
  now = new Date().toISOString(),
}) {
  const entry = catalogEntry(provider);
  if (entry.auth !== "oauth2") {
    throw new IntegrationError(
      "NOT_OAUTH",
      "This integration uses a credential form, not an OAuth redirect.",
      400,
    );
  }
  if (!encryptionConfigured(env)) {
    throw new IntegrationError(
      "ENCRYPTION_KEY_MISSING",
      "Add INTEGRATION_ENCRYPTION_KEY before connecting an OAuth integration.",
      503,
    );
  }
  const app = await resolveOAuthApp({
    platformStore,
    env,
    businessId,
    appId: entry.oauthApp,
  });
  if (!app.configured) {
    throw new IntegrationError(
      "OAUTH_NOT_CONFIGURED",
      `OAuth is not configured for this integration. Missing: ${app.missing.join(", ")}.`,
      503,
      {
        missing: app.missing,
        callbackUrl: integrationCallbackUrl(env),
        setup: entry.setup,
      },
    );
  }
  const redirectUri = integrationCallbackUrl(env);
  if (!redirectUri) {
    throw new IntegrationError(
      "APP_ORIGIN_MISSING",
      "APP_ORIGIN must be set so the OAuth callback has an exact URL.",
      503,
    );
  }
  const flowConfig = oauthFlowConfig(entry, config);
  const stateId = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const binding = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const { verifier, challenge } = await pkcePair();
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  await platformStore.createOAuthState({
    id: stateId,
    businessId,
    provider,
    userId,
    verifierEnc: await sealJson(env, { verifier }),
    bindingHash: await sha256Hex(binding),
    configJson: JSON.stringify(flowConfig),
    redirectUri,
    now,
    expiresAt,
  });
  const url = new URL(app.authorizeUrl);
  url.searchParams.set("client_id", app.clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", entry.scopes.join(" "));
  url.searchParams.set("state", stateId);
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  for (const [key, value] of Object.entries(app.extraAuthParams || {})) {
    url.searchParams.set(key, value);
  }
  return {
    authorizationUrl: url.toString(),
    state: stateId,
    redirectUri,
    bindingCookie: oauthStateCookie(stateId, binding),
  };
}

async function tokenRequest(url, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        accept: "application/json",
      },
      body: new URLSearchParams(body).toString(),
      signal: controller.signal,
    });
    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (!response.ok) {
      throw new IntegrationError(
        "OAUTH_TOKEN_REJECTED",
        "The provider rejected the token exchange.",
        502,
        { status: response.status, providerError: data?.error || null },
      );
    }
    return data || {};
  } catch (error) {
    if (error instanceof IntegrationError) throw error;
    throw new IntegrationError(
      "OAUTH_UNREACHABLE",
      "The OAuth token endpoint could not be reached.",
      502,
    );
  } finally {
    clearTimeout(timer);
  }
}

export async function completeOAuth({
  platformStore,
  env,
  stateId,
  code,
  binding,
  userId,
  businessId,
  now = new Date().toISOString(),
}) {
  if (!code) throw new IntegrationError("OAUTH_CODE_MISSING", "The provider returned no code.", 400);
  if (!binding) {
    throw new IntegrationError(
      "OAUTH_STATE_UNBOUND",
      "This OAuth callback is not bound to the browser that started it.",
      400,
    );
  }
  /* Read the state before consuming it. A mismatched browser must not be able
     to burn the legitimate user's single-use state. */
  const pending = await platformStore.getOAuthState(stateId, now);
  if (!pending) {
    throw new IntegrationError(
      "OAUTH_STATE_INVALID",
      "This OAuth state is unknown, expired or already used.",
      400,
    );
  }
  const expectedBinding = await sha256Hex(binding);
  if (!pending.binding_hash || !constantTimeEqual(pending.binding_hash, expectedBinding)) {
    throw new IntegrationError(
      "OAUTH_STATE_UNBOUND",
      "This OAuth callback is not bound to the browser that started it.",
      400,
    );
  }
  if (!userId || String(pending.user_id) !== String(userId)) {
    throw new IntegrationError(
      "OAUTH_STATE_USER_MISMATCH",
      "This OAuth state belongs to another user.",
      403,
    );
  }
  if (!businessId || String(pending.business_id) !== String(businessId)) {
    throw new IntegrationError(
      "OAUTH_STATE_BUSINESS_MISMATCH",
      "This OAuth state belongs to another workspace.",
      403,
    );
  }
  const membership = await platformStore.getActiveMembership(pending.user_id, pending.business_id);
  if (!membership || membership.role !== "owner") {
    throw new IntegrationError(
      "OAUTH_MEMBERSHIP_INVALID",
      "The user or workspace is no longer active. Start the connection again.",
      403,
    );
  }
  const state = await platformStore.consumeOAuthState(stateId, now);
  if (!state) {
    throw new IntegrationError(
      "OAUTH_STATE_INVALID",
      "This OAuth state is unknown, expired or already used.",
      400,
    );
  }
  const entry = catalogEntry(state.provider);
  const app = await resolveOAuthApp({
    platformStore,
    env,
    businessId: state.business_id,
    appId: entry.oauthApp,
  });
  if (!app.configured) {
    throw new IntegrationError("OAUTH_NOT_CONFIGURED", "OAuth client credentials are missing.", 503);
  }
  const sealed = await openJson(env, state.verifier_enc);
  const tokens = await tokenRequest(app.tokenUrl, {
    grant_type: "authorization_code",
    code,
    client_id: app.clientId,
    client_secret: app.clientSecret,
    redirect_uri: state.redirect_uri,
    code_verifier: sealed.verifier,
  });
  if (!tokens.access_token) {
    throw new IntegrationError("OAUTH_TOKEN_MISSING", "The provider returned no access token.", 502);
  }
  const expiresIn = Number(tokens.expires_in) || 0;
  const stored = {
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token || null,
    tokenType: tokens.token_type || "Bearer",
    scope: tokens.scope || entry.scopes.join(" "),
    expiresAt: expiresIn ? new Date(Date.now() + expiresIn * 1000).toISOString() : null,
  };
  const config = safeJson(state.config_json, {});
  await platformStore.upsertIntegration({
    id: crypto.randomUUID(),
    businessId: state.business_id,
    provider: state.provider,
    status: "connected",
    config,
    credentialsEnc: await sealJson(env, stored),
    scopes: String(stored.scope).split(/\s+/).filter(Boolean),
    connectedBy: state.user_id,
    health: { verified: false, checkedAt: null, note: "Token stored; health not checked yet." },
    lastCheckedAt: null,
    now,
  });
  await platformStore.addIntegrationEvent({
    businessId: state.business_id,
    provider: state.provider,
    kind: "oauth.connected",
    detail: "OAuth token exchange completed.",
    now,
  });
  /* A stored token is not a working connection. Ask the provider now and keep
     the real result, so the dashboard never shows `connected` without a test. */
  let checked;
  try {
    checked = await checkIntegrationHealth({
      platformStore,
      env,
      businessId: state.business_id,
      provider: state.provider,
      now,
    });
  } catch {
    /* Fail closed: a stored token whose test could not run is not connected. */
    const health = {
      verified: false,
      checkedAt: now,
      note: "The token was stored, but the provider test could not run. Check the connection again.",
    };
    await platformStore
      .updateIntegration({
        businessId: state.business_id,
        provider: state.provider,
        status: "error",
        health,
        lastCheckedAt: now,
        now,
      })
      .catch(() => null);
    checked = { status: "error", health };
  }
  await auditIntegrationAction({
    platformStore,
    businessId: state.business_id,
    actorUserId: state.user_id,
    provider: state.provider,
    action: checked.status === "connected" ? "oauth.connected" : "oauth.connected_unverified",
    metadata: { status: checked.status },
    now,
  });
  return {
    businessId: state.business_id,
    provider: state.provider,
    userId: state.user_id,
    status: checked.status,
    health: checked.health,
  };
}

function requireField(entry, field, value) {
  if (field.required && (!value || typeof value !== "string" || !value.trim())) {
    throw new IntegrationError(
      "INTEGRATION_FIELD_REQUIRED",
      `${field.label} is required.`,
      400,
      { field: field.key },
    );
  }
}

function httpsUrl(value, code) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new IntegrationError(code, "A valid HTTPS URL is required.", 400);
  }
  if (url.protocol !== "https:") {
    throw new IntegrationError(code, "Only HTTPS URLs are accepted.", 400);
  }
  if (url.username || url.password) {
    throw new IntegrationError(code, "Do not embed credentials in the URL.", 400);
  }
  if (isPrivateHostname(url.hostname)) {
    throw new IntegrationError(code, "Private, loopback and metadata hosts are not allowed.", 400);
  }
  return url.toString();
}

export async function connectWithCredentials({
  platformStore,
  env,
  businessId,
  userId,
  provider,
  credentials,
  now = new Date().toISOString(),
}) {
  const entry = catalogEntry(provider);
  if (entry.auth === "oauth2") {
    throw new IntegrationError(
      "OAUTH_REQUIRED",
      "This integration must be connected through its OAuth redirect.",
      400,
    );
  }
  if (!encryptionConfigured(env)) {
    throw new IntegrationError(
      "ENCRYPTION_KEY_MISSING",
      "Add INTEGRATION_ENCRYPTION_KEY before storing integration credentials.",
      503,
    );
  }
  const clean = {};
  for (const field of entry.fields) {
    const value = typeof credentials?.[field.key] === "string" ? credentials[field.key].trim() : "";
    requireField(entry, field, value);
    if (value && field.secret && value.length > 4000) {
      throw new IntegrationError("INTEGRATION_FIELD_TOO_LONG", `${field.label} is too long.`, 400);
    }
    if (value) clean[field.key] = value;
  }
  if (provider === "webhook" || provider === "custom_api") {
    const url = httpsUrl(clean.url || clean.baseUrl, "INTEGRATION_URL_INVALID");
    if (provider === "webhook") clean.url = url;
  }
  const health = await checkCredentialsHealth({ env, provider, credentials: clean }).catch(
    (error) => ({
      verified: false,
      checkedAt: now,
      note: String(error?.message || "Health check failed.").slice(0, 200),
    }),
  );
  const status = health.verified ? "connected" : "error";
  await platformStore.upsertIntegration({
    id: crypto.randomUUID(),
    businessId,
    provider,
    status,
    config: provider === "custom_api" ? { baseUrl: clean.baseUrl } : {},
    credentialsEnc: await sealJson(env, clean),
    scopes: entry.capabilities,
    connectedBy: userId,
    health,
    lastCheckedAt: health.checkedAt || now,
    now,
  });
  await platformStore.addIntegrationEvent({
    businessId,
    provider,
    kind: status === "connected" ? "credentials.verified" : "credentials.unverified",
    detail: health.note || (status === "connected" ? "Provider health check passed." : "Health check failed."),
    now,
  });
  return { provider, status, health };
}

async function fetchJson(url, options = {}) {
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
    return { ok: response.ok, status: response.status, data };
  } catch (error) {
    if (error?.name === "AbortError") {
      throw new IntegrationError("INTEGRATION_TIMEOUT", "The provider did not respond in time.", 504);
    }
    throw new IntegrationError(
      "INTEGRATION_UNREACHABLE",
      "The provider could not be reached.",
      502,
    );
  } finally {
    clearTimeout(timer);
  }
}

async function checkCredentialsHealth({ env, provider, credentials }) {
  const now = new Date().toISOString();
  if (provider === "webhook") {
    return {
      verified: false,
      checkedAt: now,
      note: "Signing secret stored. Delivery is verified on the first approved call.",
    };
  }
  if (provider === "custom_api") {
    const result = await fetchJson(credentials.baseUrl, {
      headers: { authorization: `Bearer ${credentials.token}`, accept: "application/json" },
    });
    return {
      verified: result.status < 500,
      checkedAt: now,
      status: result.status,
      note: result.ok
        ? "Base URL answered."
        : `Base URL answered with HTTP ${result.status}.`,
    };
  }
  if (provider === "email_resend") {
    const result = await fetchJson("https://api.resend.com/domains", {
      headers: { authorization: `Bearer ${credentials.apiKey}` },
    });
    /* A sending-only key cannot list domains. Resend answers 401 with
       `restricted_api_key`; that still proves the key is valid for sending. */
    const restrictedSendingKey =
      result.status === 401 &&
      (result.data?.name === "restricted_api_key" ||
        /restricted[_ ]api[_ ]key/i.test(String(result.data?.message || "")));
    return {
      verified: result.ok || restrictedSendingKey,
      checkedAt: now,
      status: result.status,
      note: result.ok
        ? "Resend key accepted."
        : restrictedSendingKey
          ? "Resend accepted the sending key. Domain listing needs a key with Full access."
          : `Resend returned HTTP ${result.status}.`,
    };
  }
  if (provider === "whatsapp_cloud") {
    const result = await fetchJson(
      `https://graph.facebook.com/v20.0/${encodeURIComponent(credentials.phoneNumberId)}?fields=verified_name`,
      { headers: { authorization: `Bearer ${credentials.accessToken}` } },
    );
    return {
      verified: result.ok,
      checkedAt: now,
      status: result.status,
      note: result.ok
        ? `WhatsApp number: ${result.data?.verified_name || "verified"}.`
        : `Meta returned HTTP ${result.status}.`,
    };
  }
  if (provider === "hubspot") {
    const result = await fetchJson("https://api.hubapi.com/crm/v3/objects/contacts?limit=1", {
      headers: { authorization: `Bearer ${credentials.accessToken}` },
    });
    return {
      verified: result.ok,
      checkedAt: now,
      status: result.status,
      note: result.ok ? "HubSpot token accepted." : `HubSpot returned HTTP ${result.status}.`,
    };
  }
  if (provider === "pipedrive") {
    const result = await fetchJson("https://api.pipedrive.com/v1/users/me", {
      headers: { "x-api-token": credentials.apiToken },
    });
    return {
      verified: result.ok,
      checkedAt: now,
      status: result.status,
      note: result.ok ? "Pipedrive token accepted." : `Pipedrive returned HTTP ${result.status}.`,
    };
  }
  return { verified: false, checkedAt: now, note: "No health check is implemented for this provider." };
}

async function refreshOAuth({ platformStore, env, businessId, provider, stored, now }) {
  const entry = catalogEntry(provider);
  const app = await resolveOAuthApp({
    platformStore,
    env,
    businessId,
    appId: entry.oauthApp,
  });
  if (!app.configured) {
    throw new IntegrationError("OAUTH_NOT_CONFIGURED", "OAuth client credentials are missing.", 503);
  }
  if (!stored.refreshToken) {
    throw new IntegrationError(
      "INTEGRATION_REAUTH_REQUIRED",
      "This connection has no refresh token. Reconnect it.",
      409,
    );
  }
  const tokens = await tokenRequest(app.tokenUrl, {
    grant_type: "refresh_token",
    refresh_token: stored.refreshToken,
    client_id: app.clientId,
    client_secret: app.clientSecret,
  });
  if (!tokens.access_token) {
    throw new IntegrationError("INTEGRATION_REAUTH_REQUIRED", "The provider returned no token.", 409);
  }
  const expiresIn = Number(tokens.expires_in) || 0;
  const next = {
    ...stored,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token || stored.refreshToken,
    expiresAt: expiresIn ? new Date(Date.now() + expiresIn * 1000).toISOString() : null,
  };
  await platformStore.updateIntegration({
    businessId,
    provider,
    credentialsEnc: await sealJson(env, next),
    now,
  });
  return next;
}

export async function getAccessToken({ platformStore, env, businessId, provider, now = new Date().toISOString() }) {
  const row = await platformStore.getIntegration(businessId, provider);
  if (!row || !row.credentials_enc) {
    throw new IntegrationError(
      "INTEGRATION_NOT_CONNECTED",
      "This integration is not connected for this workspace.",
      409,
      { provider },
    );
  }
  const stored = await openJson(env, row.credentials_enc);
  if (stored.accessToken && (!stored.expiresAt || Date.parse(stored.expiresAt) > Date.now() + 60_000)) {
    return stored.accessToken;
  }
  if (stored.refreshToken) {
    try {
      const refreshed = await refreshOAuth({
        platformStore,
        env,
        businessId,
        provider,
        stored,
        now,
      });
      return refreshed.accessToken;
    } catch (error) {
      const providerError = error?.detail?.providerError || null;
      const reauth =
        error?.code === "INTEGRATION_REAUTH_REQUIRED" ||
        (error?.code === "OAUTH_TOKEN_REJECTED" && providerError === "invalid_grant");
      await auditIntegrationAction({
        platformStore,
        businessId,
        actorUserId: row.connected_by || null,
        provider,
        action: reauth ? "integration.reauth_required" : "integration.refresh_failed",
        metadata: { code: error?.code || "REFRESH_FAILED", providerError },
        now,
      });
      if (reauth) {
        throw new IntegrationError(
          "INTEGRATION_REAUTH_REQUIRED",
          "Google revoked or expired this connection. Reconnect it.",
          409,
        );
      }
      throw error;
    }
  }
  await auditIntegrationAction({
    platformStore,
    businessId,
    actorUserId: row.connected_by || null,
    provider,
    action: "integration.reauth_required",
    metadata: { reason: stored.accessToken ? "expired_without_refresh" : "missing_token" },
    now,
  });
  throw new IntegrationError(
    "INTEGRATION_REAUTH_REQUIRED",
    "This connection expired and has no refresh token. Reconnect it.",
    409,
  );
}

async function checkSheetsHealth({ token, config, now }) {
  const testSpreadsheetId = String(config?.testSpreadsheetId || "").trim();
  const testRange = String(config?.testRange || "A1:B2").trim();
  if (!SHEET_TEST_ID.test(testSpreadsheetId)) {
    return {
      verified: false,
      checkedAt: now,
      code: "SHEETS_TEST_SHEET_REQUIRED",
      note: "Add a test spreadsheet id before the Sheets connection can be verified.",
    };
  }
  if (!SHEET_TEST_RANGE.test(testRange)) {
    return {
      verified: false,
      checkedAt: now,
      code: "SHEETS_TEST_RANGE_INVALID",
      note: "The test range is invalid. Use a range such as A1:B2.",
    };
  }
  const result = await fetchJson(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      testSpreadsheetId,
    )}/values/${encodeURIComponent(testRange)}?majorDimension=ROWS`,
    { headers: { authorization: `Bearer ${token}` } },
  );
  if (!result.ok) {
    return {
      verified: false,
      checkedAt: now,
      status: result.status,
      code: result.status === 403 ? "GOOGLE_SCOPE_REQUIRED" : "SHEETS_HEALTH_FAILED",
      note:
        result.status === 403
          ? "Google rejected the test read. The Sheets scope is missing or the account cannot open the test sheet."
          : `Google Sheets returned HTTP ${result.status}.`,
    };
  }
  return {
    verified: true,
    checkedAt: now,
    status: result.status,
    note: "Google Sheets test read succeeded.",
  };
}

export async function checkIntegrationHealth({
  platformStore,
  env,
  businessId,
  provider,
  now = new Date().toISOString(),
}) {
  const entry = catalogEntry(provider);
  const row = await platformStore.getIntegration(businessId, provider);
  if (!row || !row.credentials_enc) {
    return {
      provider,
      status: "not_connected",
      health: { verified: false, checkedAt: now, note: "No stored credentials." },
    };
  }
  const stored = await openJson(env, row.credentials_enc);
  const grantedScopes = safeJson(row.scopes_json, []);
  const missingScopes = (entry.scopes || []).filter((scope) => !grantedScopes.includes(scope));
  if (entry.auth === "oauth2" && missingScopes.length) {
    const health = {
      verified: false,
      checkedAt: now,
      code: "GOOGLE_SCOPE_REQUIRED",
      note: `Google did not grant the required scope: ${missingScopes.join(", ")}. Reconnect and approve it.`,
    };
    await platformStore.updateIntegration({
      businessId,
      provider,
      status: "error",
      health,
      lastCheckedAt: now,
      now,
    });
    return { provider, status: "error", health };
  }
  let health;
  if (entry.auth === "oauth2") {
    try {
      const token = await getAccessToken({ platformStore, env, businessId, provider, now });
      if (provider === "google_calendar") {
        const result = await fetchJson(
          "https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=1",
          { headers: { authorization: `Bearer ${token}` } },
        );
        health = {
          verified: result.ok,
          checkedAt: now,
          status: result.status,
          note: result.ok ? "Calendar API answered." : `Google returned HTTP ${result.status}.`,
        };
      } else if (provider === "google_gmail" || provider === "google_gmail_read") {
        const result = await fetchJson("https://gmail.googleapis.com/gmail/v1/users/me/profile", {
          headers: { authorization: `Bearer ${token}` },
        });
        health = {
          verified: result.ok,
          checkedAt: now,
          status: result.status,
          note: result.ok ? "Gmail API answered." : `Google returned HTTP ${result.status}.`,
        };
      } else if (provider === "google_calendar_read") {
        const result = await fetchJson(
          "https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=1",
          { headers: { authorization: `Bearer ${token}` } },
        );
        health = {
          verified: result.ok,
          checkedAt: now,
          status: result.status,
          note: result.ok ? "Calendar API answered." : `Google returned HTTP ${result.status}.`,
        };
      } else if (provider === "google_sheets_read" || provider === "google_sheets_write") {
        health = await checkSheetsHealth({
          token,
          config: safeJson(row.config_json, {}),
          now,
        });
      } else if (provider === "hubspot") {
        const result = await fetchJson("https://api.hubapi.com/crm/v3/objects/contacts?limit=1", {
          headers: { authorization: `Bearer ${token}` },
        });
        health = {
          verified: result.ok,
          checkedAt: now,
          status: result.status,
          note: result.ok ? "HubSpot API answered." : `HubSpot returned HTTP ${result.status}.`,
        };
      } else {
        health = { verified: false, checkedAt: now, note: "No health check for this provider." };
      }
    } catch (error) {
      health = {
        verified: false,
        checkedAt: now,
        note: String(error?.message || "Health check failed.").slice(0, 200),
        code: error?.code || "HEALTH_CHECK_FAILED",
        reauthRequired: error?.code === "INTEGRATION_REAUTH_REQUIRED",
      };
    }
  } else {
    health = await checkCredentialsHealth({ env, provider, credentials: stored }).catch((error) => ({
      verified: false,
      checkedAt: now,
      note: String(error?.message || "Health check failed.").slice(0, 200),
    }));
  }
  await platformStore.updateIntegration({
    businessId,
    provider,
    status: health.verified ? "connected" : "error",
    health,
    lastCheckedAt: now,
    now,
  });
  return { provider, status: health.verified ? "connected" : "error", health };
}

export async function disconnectIntegration({
  platformStore,
  env,
  businessId,
  provider,
  userId,
  now = new Date().toISOString(),
}) {
  catalogEntry(provider);
  /* Delete the local credential only after asking the provider to revoke it.
     Revocation is best-effort but its real result is stored and returned, so a
     connection is never described as revoked when Google did not confirm it. */
  const revocation = { attempted: false, revoked: false, error: null };
  let decryptFailed = false;
  if (String(provider).startsWith("google_")) {
    const row = await platformStore.getIntegration(businessId, provider).catch(() => null);
    let token = null;
    if (row?.credentials_enc && !env) {
      decryptFailed = true;
    }
    if (row?.credentials_enc && env) {
      try {
        const credentials = await openJson(env, row.credentials_enc);
        token =
          credentials.refreshToken ||
          credentials.refresh_token ||
          credentials.accessToken ||
          credentials.access_token ||
          null;
      } catch {
        /* A credential we cannot read is still a credential. Never delete it. */
        decryptFailed = true;
        token = null;
      }
    }
    if (decryptFailed) {
      const health = {
        verified: false,
        checkedAt: now,
        code: "INTEGRATION_CREDENTIALS_BLOCKED",
        blocked: true,
        note: "Stored Google credentials could not be decrypted. The connection is blocked and needs operator intervention before it can be removed.",
      };
      await platformStore.updateIntegration({
        businessId,
        provider,
        status: "error",
        health,
        lastCheckedAt: now,
        now,
      });
      await platformStore.addIntegrationEvent({
        businessId,
        provider,
        kind: "credentials_blocked",
        detail: health.note,
        now,
      });
      await auditIntegrationAction({
        platformStore,
        businessId,
        actorUserId: userId,
        provider,
        action: "integration.disconnect_blocked",
        metadata: { reason: "credentials_undecryptable" },
        now,
      });
      return { provider, status: "blocked", blocked: true, revocation };
    }
    if (token) {
      revocation.attempted = true;
      try {
        const response = await fetch("https://oauth2.googleapis.com/revoke", {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ token }).toString(),
          redirect: "manual",
        });
        await response.text().catch(() => "");
        revocation.revoked = response.ok;
        revocation.status = response.status;
        if (!response.ok) revocation.error = `Google revocation returned HTTP ${response.status}.`;
      } catch {
        revocation.error = "Google revocation could not be reached.";
      }
    } else {
      revocation.error = "No stored token was available to revoke at Google.";
    }
  }
  /* Keep the credential when Google was reached but refused the revocation.
     Deleting it would leave a live remote grant with no token to retry. */
  if (revocation.attempted && !revocation.revoked) {
    await platformStore.updateIntegration({
      businessId,
      provider,
      status: "revocation_pending",
      health: {
        verified: false,
        checkedAt: now,
        code: "REVOCATION_PENDING",
        revocationPending: true,
        note: revocation.error || "Google did not confirm the token revocation.",
      },
      lastCheckedAt: now,
      now,
    });
    await platformStore.addIntegrationEvent({
      businessId,
      provider,
      kind: "revocation_failed",
      detail: `Google did not confirm the token revocation. The credential is kept so the owner can retry. ${revocation.error || ""}`.trim(),
      now,
    });
    if (userId) {
      await platformStore.run(
        `INSERT INTO audit_log (id, actor_user_id, business_id, action, target_type, target_id, metadata_json, created_at)
         VALUES (?, ?, ?, 'integration.disconnect_failed', 'integration', ?, ?, ?)`,
        crypto.randomUUID(),
        userId,
        businessId,
        provider,
        JSON.stringify({ revocationAttempted: true, revoked: false }),
        now,
      );
    }
    await notify({
      platformStore,
      env,
      businessId,
      category: "integration_disconnected",
      dedupeKey: `integration:${provider}:revocation:${now.slice(0, 10)}`,
      title: "Avenoris — Connection needs attention",
      body: "The provider did not confirm the disconnect. Open Integrations to retry.",
      url: "/os/#integrations",
      severity: "critical",
      audience: "business",
    }).catch(() => null);
    return { provider, status: "revocation_pending", revocation };
  }
  await platformStore.deleteIntegration(businessId, provider);
  await platformStore.addIntegrationEvent({
    businessId,
    provider,
    kind: "disconnected",
    detail: revocation.revoked
      ? "Google confirmed the token revocation and local credentials were deleted."
      : `Local credentials were deleted. ${revocation.error || "No remote grant was present."}`,
    now,
  });
  if (userId) {
    await platformStore.run(
      `INSERT INTO audit_log (id, actor_user_id, business_id, action, target_type, target_id, metadata_json, created_at)
       VALUES (?, ?, ?, 'integration.disconnected', 'integration', ?, ?, ?)`,
      crypto.randomUUID(),
      userId,
      businessId,
      provider,
      JSON.stringify({ revocationAttempted: revocation.attempted, revoked: revocation.revoked }),
      now,
    );
  }
  await notify({
    platformStore,
    env,
    businessId,
    category: "integration_disconnected",
    dedupeKey: `integration:${provider}:${now.slice(0, 10)}`,
    title: "Avenoris — Integration disconnected",
    body: "A connected service was disconnected. Open Integrations if it must be reconnected.",
    url: "/os/#integrations",
    severity: "warning",
    audience: "business",
  }).catch(() => null);
  await notifyPlatform({
    platformStore,
    env,
    category: "integration_disconnected",
    dedupeKey: `integration:${provider}:${now.slice(0, 10)}`,
    title: "Avenoris — Integration disconnected",
    body: "A customer integration was disconnected. Open the Agency Center to inspect it.",
    url: "/os/#platform",
    severity: "warning",
    sourceBusinessId: businessId,
  }).catch(() => null);
  return { provider, status: "not_connected", revocation };
}

/* --------------------------------------------------------- provider actions */

function requireConnected(providerRow) {
  if (!providerRow) {
    throw new IntegrationError(
      "INTEGRATION_NOT_CONNECTED",
      "Connect this provider before using it.",
      409,
    );
  }
}

async function credentialsFor({ platformStore, env, businessId, provider }) {
  const row = await platformStore.getIntegration(businessId, provider);
  requireConnected(row);
  return openJson(env, row.credentials_enc);
}

/* A newline in a MIME header lets a model output add a hidden recipient. Reject
   it; never try to repair it. */
function emailHeader(value, label, max = 200) {
  const raw = String(value || "");
  if (/[\r\n\u0000]/.test(raw)) {
    throw new IntegrationError(
      "EMAIL_HEADER_INVALID",
      `${label} cannot contain a line break.`,
      400,
    );
  }
  return raw.trim().slice(0, max);
}

export async function sendEmail({
  platformStore,
  env,
  businessId,
  to,
  subject,
  text,
  html,
  from,
}) {
  if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(to))) {
    throw new IntegrationError("INVALID_RECIPIENT", "A valid recipient address is required.", 400);
  }
  if (!subject || !text) {
    throw new IntegrationError("EMAIL_CONTENT_REQUIRED", "A subject and body are required.", 400);
  }
  const recipient = emailHeader(to, "Recipient", 320);
  const subjectHeader = emailHeader(subject, "Subject", 200);
  const resend = await platformStore.getIntegration(businessId, "email_resend");
  if (resend?.credentials_enc) {
    const credentials = await openJson(env, resend.credentials_enc);
    const result = await fetchJson("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        authorization: `Bearer ${credentials.apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        from: emailHeader(from || credentials.fromAddress, "Sender", 320),
        to: [recipient],
        subject: subjectHeader,
        text: String(text).slice(0, 20000),
        ...(html ? { html: String(html).slice(0, 40000) } : {}),
      }),
    });
    if (!result.ok) {
      const code =
        result.status === 401 || result.status === 403
          ? "EMAIL_INTEGRATION_REJECTED"
          : "EMAIL_PROVIDER_REJECTED";
      throw new IntegrationError(
        code,
        `The email provider returned HTTP ${result.status}.`,
        502,
        { status: result.status },
      );
    }
    return { provider: "email_resend", id: result.data?.id || null, status: "sent" };
  }
  const token = await getAccessToken({ platformStore, env, businessId, provider: "google_gmail" });
  const raw = [
    `To: ${recipient}`,
    `Subject: ${subjectHeader}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "",
    text,
  ].join("\r\n");
  const encoded = base64url(new TextEncoder().encode(raw));
  const result = await fetchJson("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ raw: encoded }),
  });
  if (!result.ok) {
    const code =
      result.status === 401 || result.status === 403
        ? "EMAIL_INTEGRATION_REJECTED"
        : "EMAIL_PROVIDER_REJECTED";
    throw new IntegrationError(
      code,
      `Gmail returned HTTP ${result.status}.`,
      502,
      { status: result.status },
    );
  }
  return { provider: "google_gmail", id: result.data?.id || null, status: "sent" };
}

/* The business profile is the tenant's own time zone. A deployment default is
   only a fallback, so a customer in another country gets the correct day. */
export async function businessTimeZone({ platformStore, businessId, env }) {
  const row = await platformStore
    .first("SELECT profile_json FROM businesses WHERE id = ?", businessId)
    .catch(() => null);
  let profile = {};
  try {
    profile = JSON.parse(row?.profile_json || "{}") || {};
  } catch {
    profile = {};
  }
  const candidate = String(profile.timezone || "").trim();
  if (candidate) {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: candidate });
      return candidate;
    } catch {
      /* An invalid stored zone falls through to the deployment default. */
    }
  }
  return env.CALENDAR_TIMEZONE || "Europe/Amsterdam";
}

export async function createCalendarEvent({
  platformStore,
  env,
  businessId,
  summary,
  start,
  end,
  description,
  timezone = null,
}) {
  const zone = timezone || (await businessTimeZone({ platformStore, businessId, env }));
  if (!summary || !start || !end) {
    throw new IntegrationError(
      "EVENT_FIELDS_REQUIRED",
      "A summary, start and end are required.",
      400,
    );
  }
  const token = await getAccessToken({ platformStore, env, businessId, provider: "google_calendar" });
  const result = await fetchJson(
    "https://www.googleapis.com/calendar/v3/calendars/primary/events",
    {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        summary: String(summary).slice(0, 200),
        description: description ? String(description).slice(0, 2000) : undefined,
        start: { dateTime: start, timeZone: zone },
        end: { dateTime: end, timeZone: zone },
      }),
    },
  );
  if (!result.ok) {
    throw new IntegrationError(
      "CALENDAR_PROVIDER_REJECTED",
      `Google Calendar returned HTTP ${result.status}.`,
      502,
    );
  }
  return { provider: "google_calendar", id: result.data?.id || null, status: "created" };
}

export async function upsertCrmContact({
  platformStore,
  env,
  businessId,
  email,
  firstName,
  lastName,
  company,
  properties = {},
}) {
  if (!email) {
    throw new IntegrationError("CRM_EMAIL_REQUIRED", "An email address is required.", 400);
  }
  const hubspot = await platformStore.getIntegration(businessId, "hubspot");
  if (hubspot?.credentials_enc) {
    const token = await getAccessToken({ platformStore, env, businessId, provider: "hubspot" });
    const body = {
      properties: {
        email,
        firstname: firstName || "",
        lastname: lastName || "",
        company: company || "",
        ...properties,
      },
    };
    const result = await fetchJson("https://api.hubapi.com/crm/v3/objects/contacts", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (result.status === 409) {
      return { provider: "hubspot", status: "existing", id: null };
    }
    if (!result.ok) {
      throw new IntegrationError(
        "CRM_PROVIDER_REJECTED",
        `HubSpot returned HTTP ${result.status}.`,
        502,
      );
    }
    return { provider: "hubspot", status: "created", id: result.data?.id || null };
  }
  const pipedrive = await platformStore.getIntegration(businessId, "pipedrive");
  if (!pipedrive?.credentials_enc) {
    throw new IntegrationError(
      "INTEGRATION_NOT_CONNECTED",
      "Connect HubSpot or Pipedrive before using CRM actions.",
      409,
    );
  }
  const credentials = await openJson(env, pipedrive.credentials_enc);
  const result = await fetchJson("https://api.pipedrive.com/v1/persons", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-token": credentials.apiToken,
    },
      body: JSON.stringify({ name: `${firstName || ""} ${lastName || ""}`.trim() || email, email: [{ value: email, primary: true }] }),
  });
  if (!result.ok) {
    throw new IntegrationError(
      "CRM_PROVIDER_REJECTED",
      `Pipedrive returned HTTP ${result.status}.`,
      502,
    );
  }
  return { provider: "pipedrive", status: "created", id: result.data?.data?.id || null };
}

export async function sendWhatsAppMessage({
  platformStore,
  env,
  businessId,
  to,
  templateName,
  languageCode = "en",
  components = [],
}) {
  if (!to || !templateName) {
    throw new IntegrationError(
      "WHATSAPP_FIELDS_REQUIRED",
      "A recipient and an approved template name are required.",
      400,
    );
  }
  const credentials = await credentialsFor({
    platformStore,
    env,
    businessId,
    provider: "whatsapp_cloud",
  });
  const result = await fetchJson(
    `https://graph.facebook.com/v20.0/${encodeURIComponent(credentials.phoneNumberId)}/messages`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${credentials.accessToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: String(to).replace(/[^\d+]/g, ""),
        type: "template",
        template: {
          name: templateName,
          language: { code: languageCode },
          ...(components.length ? { components } : {}),
        },
      }),
    },
  );
  if (!result.ok) {
    throw new IntegrationError(
      "WHATSAPP_PROVIDER_REJECTED",
      `Meta returned HTTP ${result.status}.`,
      502,
    );
  }
  return { provider: "whatsapp_cloud", status: "accepted", id: result.data?.messages?.[0]?.id || null };
}
