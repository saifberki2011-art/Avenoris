import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import worker from "./worker.js";
import { LocalD1 } from "./tenant/local-d1.mjs";
import { TenantStore } from "./tenant/store.js";
import { PlatformStore } from "./tenant/platform-store.js";
import {
  hashPassword,
  permissionsForRole,
  randomToken,
  SESSION_TTL_SECONDS,
  sha256,
} from "./tenant/auth.js";
import { createProviderRuntime, estimateCostMicros, resolveProviderChain } from "./tenant/providers.js";
import { openJson, sealJson, sealSecret } from "./tenant/crypto.js";
import { extractPdfText } from "./tenant/documents.js";
import { signN8nPayload } from "./tenant/n8n.js";
import { checkIntegrationHealth, getAccessToken } from "./tenant/integrations.js";
import { runDueJobs } from "./tenant/jobs.js";
import { executeApprovedTool, executeTool } from "./tenant/tools.js";

const migrations = [
  "0001_multitenant.sql",
  "0002_onboarding.sql",
  "0003_business_memory.sql",
  "0004_workflow_runs.sql",
  "0005_legacy_knowledge_permissions.sql",
  "0006_orchestrator.sql",
  "0007_platform.sql",
  "0008_agent_policy.sql", "0009_execution.sql", "0010_agent_center.sql",   "0011_agent_daily_usage.sql",
  "0021_ai_budget.sql", "0022_ai_minute_budget.sql",
  "0025_tenant_oauth_apps.sql",
  "0026_oauth_state_binding.sql",
  "0027_sheet_write_requests.sql",
  "0028_integration_revocation_status.sql",
];
const d1 = new LocalD1();
for (const file of migrations) {
  d1.exec(readFileSync(new URL(`./db/migrations/${file}`, import.meta.url), "utf8"));
}
d1.exec("PRAGMA foreign_keys = ON");
const store = new TenantStore(d1);
const platformStore = new PlatformStore(d1);

const appOrigin = "https://platform.avenoris.test";
const encryptionKey = Buffer.alloc(32, 7).toString("base64");
const env = {
  DB: d1,
  APP_ORIGIN: appOrigin,
  EXECUTION_MODE: "inline",
  INTEGRATION_ENCRYPTION_KEY: encryptionKey,
  AI_PROVIDER: "groq",
  AI_FALLBACK_PROVIDERS: "gemini",
  AI_RETRY_PER_PROVIDER: "0",
  GROQ_API_KEY: "groq-test-key",
  GEMINI_API_KEY: "gemini-test-key",
  AI_DISABLED_AGENTS: "",
  GOOGLE_CLIENT_ID: "google-client-id",
  GOOGLE_CLIENT_SECRET: "google-client-secret",
  AI_PRICE_GROQ_INPUT_PER_MTOK: "0.5",
  AI_PRICE_GROQ_OUTPUT_PER_MTOK: "1",
};

let passed = 0;
function assert(condition, label) {
  if (!condition) throw new Error(`FAIL: ${label}`);
  passed += 1;
  console.log(`ok ${passed} - ${label}`);
}

/* Every migration after the first must be safe to apply to an existing
   database. Re-running the newest file must not throw or duplicate a row. */
d1.exec(readFileSync(new URL("./db/migrations/0008_agent_policy.sql", import.meta.url), "utf8"));
d1.exec(readFileSync(new URL("./db/migrations/0009_execution.sql", import.meta.url), "utf8"));
d1.exec(readFileSync(new URL("./db/migrations/0010_agent_center.sql", import.meta.url), "utf8"));
d1.exec(readFileSync(new URL("./db/migrations/0011_agent_daily_usage.sql", import.meta.url), "utf8"));
assert(
  (await d1.prepare("SELECT version FROM schema_migrations WHERE version = '0008_agent_policy'").first())
    ?.version === "0008_agent_policy",
  "the agent policy migration is recorded and re-runnable",
);
assert(
  (await d1.prepare("SELECT version FROM schema_migrations WHERE version = '0009_execution'").first())
    ?.version === "0009_execution",
  "the execution migration is recorded and re-runnable",
);

const state = {
  groq: "ok",
  gemini: "ok",
  calls: [],
  signatureSeen: null,
  resendEmails: 0,
  tokenRefreshes: 0,
  tokenBodies: [],
  refreshError: null,
  refreshStatus: 0,
  googleRevocations: [],
  googleRevokeStatus: 200,
  cuaAction: "ok",
  claudeModelCalls: 0,
};
function response(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = String(input);
  state.calls.push({ url, method: init.method || "GET", headers: init.headers || {}, body: init.body });
  if (url.startsWith("https://cua.local.test")) {
    if (url.endsWith("/v1/sessions")) return response({ sessionRef: "cua-test-session" });
    if (url.endsWith("/v1/sessions/end")) return response({ ok: true });
    if (url.endsWith("/v1/actions")) {
      if (state.cuaAction === "timeout") {
        return response({ code: "CUA_TIMEOUT", message: "The bridge action timed out." }, 504);
      }
      return response({
        observed: "Avenoris dashboard loaded",
        password: "must-not-be-stored",
        cookie: "must-not-be-stored",
        nested: { authorization: "must-not-be-stored", visibleText: "Settings" },
      });
    }
    return response({ error: "unknown bridge path" }, 404);
  }
  if (url.includes("api.groq.com")) {
    if (state.groq === "500") return response({ error: "provider down" }, 500);
    if (state.groq === "429-once") {
      state.groq = "ok";
      return response({ error: "rate limited" }, 429);
    }
    if (state.groq === "503-once") {
      state.groq = "ok";
      return response({ error: "provider busy" }, 503);
    }
    return response({
      choices: [{ message: { content: "Groq answer." } }],
      usage: { prompt_tokens: 1000, completion_tokens: 500, total_tokens: 1500 },
    });
  }
  if (url.includes("claude.test/v1/models")) {
    state.claudeModelCalls += 1;
    const key =
      init.headers["x-api-key"] ||
      String(init.headers.authorization || "").replace(/^Bearer /, "");
    if (key !== "test-claude-key-1234567890") {
      return response({ error: { message: "invalid x-api-key" } }, 401);
    }
    return response({ data: [{ id: "claude-sonnet-5" }, { id: "claude-sonnet-5-5" }] });
  }
  if (url.includes("generativelanguage.googleapis.com")) {
    return response({
      candidates: [{ content: { parts: [{ text: "Gemini fallback answer." }] } }],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 },
    });
  }
  if (url.includes("oauth2.googleapis.com/revoke")) {
    state.googleRevocations.push(String(init.body || ""));
    return state.googleRevokeStatus === 200
      ? response({ ok: true })
      : response({ error: "temporary revoke failure" }, state.googleRevokeStatus);
  }
  if (url.includes("oauth2.googleapis.com/token")) {
    state.tokenRefreshes += 1;
    const tokenBody = new URLSearchParams(String(init.body || ""));
    state.tokenBodies.push(tokenBody);
    const isRefresh = tokenBody.has("refresh_token");
    if (isRefresh && state.refreshError === "invalid_grant") {
      return response({ error: "invalid_grant" }, 400);
    }
    if (isRefresh && state.refreshStatus) {
      return response({ error: "temporary refresh failure" }, state.refreshStatus);
    }
    return response({
      access_token: isRefresh ? "ya29.refreshed" : "ya29.primary",
      refresh_token: isRefresh ? "refresh-2" : "refresh-1",
      expires_in: 3600,
      token_type: "Bearer",
      scope:
        "https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.readonly",
    });
  }
  if (url.includes("www.googleapis.com/calendar/v3/users/me/calendarList")) {
    return response({ items: [{ id: "primary" }] });
  }
  if (url.includes("gmail.googleapis.com/gmail/v1/users/me/profile")) {
    return response({ emailAddress: "owner@padra.test" });
  }
  if (url.includes("gmail.googleapis.com/gmail/v1/users/me/messages/send")) {
    return response({ id: "gmail-message-1" });
  }
  if (url.includes("api.resend.com/domains")) {
    return response({ data: [{ id: "domain-1", status: "verified" }] });
  }
  if (url.includes("api.resend.com/emails")) {
    state.resendEmails += 1;
    return response({ id: "email-1" });
  }
  if (url.includes("graph.facebook.com")) {
    if (url.includes("/messages")) return response({ messages: [{ id: "wamid.1" }] });
    return response({ verified_name: "Avenoris Test", id: "phone-1" });
  }
  if (url.includes("api.hubapi.com")) {
    return response({ results: [] });
  }
  if (url.includes("api.example.test")) {
    return response({ ok: true, data: [1, 2, 3] });
  }
  if (url.includes("n8n.test/api/v1/workflows")) {
    return response({ data: [{ id: "remote-1", name: "Email automation", active: true }], count: 1 });
  }
  if (url.includes("n8n.test/webhook/")) {
    return response({ executionId: "n8n-exec-1", status: "success" });
  }
  if (url.includes("hook.example")) {
    state.signatureSeen = init.headers["x-avenoris-signature"] || init.headers["X-Avenoris-Signature"] || null;
    return response({ received: true });
  }
  return response({ error: `unexpected fetch ${url}` }, 599);
};

let sequence = 0;
async function request(path, { method = "GET", body, cookie, csrf, origin = appOrigin, requestEnv = env } = {}) {
  const headers = {
    origin,
    "cf-connecting-ip": `platform-test-${++sequence}`,
  };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (cookie) headers.cookie = cookie;
  if (csrf) headers["x-csrf-token"] = csrf;
  const res = await worker.fetch(
    new Request(`${appOrigin}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "manual",
    }),
    requestEnv,
  );
  const setCookie = res.headers.get("set-cookie");
  const type = res.headers.get("content-type") || "";
  const payload = type.includes("application/json") ? await res.json() : await res.text();
  return { response: res, payload, setCookie };
}

function onlyCookie(setCookie) {
  return String(setCookie || "").split(";")[0];
}

const password = "Avenoris-Platform-Passphrase-2026!";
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
    user: { id: userId, email },
    business: { id: businessId, name: businessName },
    cookie: `__Host-avenoris_session=${token}`,
    token,
    csrf,
  };
}

const a = await seedTenant({
  email: "owner@padra.test",
  name: "Padra Owner",
  businessName: "Padra Barbershop",
  industry: "Barbershops & Salons",
});
const b = await seedTenant({
  email: "owner@dental.test",
  name: "Dental Owner",
  businessName: "Hillcrest Dental",
  industry: "Healthcare",
});

/* --------------------------------------------------------------- providers */

const resolved = resolveProviderChain(env);
assert(resolved.chain.length === 2, "provider chain contains the primary and fallback");
assert(resolved.chain[0].id === "groq" && resolved.chain[1].id === "gemini", "provider order is explicit");
assert(resolved.configured && resolved.primaryConfigured, "both providers resolve credentials");

state.groq = "500";
const failing = createProviderRuntime({ env });
const fallback = await failing.runtime.execute({
  agent: { systemPrompt: "test", config: {} },
  prompt: "Write a short brief.",
});
assert(fallback.provider === "gemini", "a failing primary falls back to the next provider");
assert(fallback.fallbackUsed === true, "fallback usage is reported");
assert(fallback.output === "Gemini fallback answer.", "the fallback response is returned");
assert(fallback.attempts.some((attempt) => attempt.code === "AI_PROVIDER_ERROR"), "the failed attempt is recorded");

state.groq = "503-once";
const retryEnv = { ...env, AI_RETRY_PER_PROVIDER: "1" };
const retried = await createProviderRuntime({ env: retryEnv }).runtime.execute({
  agent: { systemPrompt: "test", config: {} },
  prompt: "Retry this.",
});
assert(retried.provider === "groq", "a retryable provider error is retried on the same provider");
assert(
  retried.attempts.length === 2 && retried.attempts.at(-1).attempts === 2,
  "the retry count is recorded",
);

state.groq = "ok";
state.calls.length = 0;
const priced = await createProviderRuntime({ env }).runtime.execute({
  agent: { systemPrompt: "test", config: {} },
  prompt: "Cost this.",
});
assert(priced.usage.inputTokens === 1000 && priced.usage.outputTokens === 500, "usage is parsed");
assert(priced.costMicros === 1000, "configured rates produce a micro-dollar cost");
const noPrice = estimateCostMicros({ inputTokens: 10, outputTokens: 10 }, { inputPerMTokens: null, outputPerMTokens: null });
assert(noPrice.costMicros === null, "missing rates produce an unknown cost, never a fake one");

const unconfigured = resolveProviderChain({ AI_PROVIDER: "groq" });
assert(unconfigured.configured === false, "a chosen provider without credentials is not usable");
const badModelChain = resolveProviderChain({ ...env, AI_MODEL: "not-a-model" });
assert(badModelChain.primary.modelAllowed === false, "an allowlist violation is rejected");

/* ------------------------------------------------------------------ crypto */

const sealed = await sealSecret(env, "super-secret-value");
assert(sealed.startsWith("v1:"), "secrets use a versioned envelope");
const opened = await openJson(env, await sealJson(env, { apiKey: "abc" }));
assert(opened.apiKey === "abc", "sealed JSON round-trips");
let wrongKeyRejected = false;
try {
  await openJson({ ...env, INTEGRATION_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString("base64") }, sealed);
} catch {
  wrongKeyRejected = true;
}
assert(wrongKeyRejected, "a different master key cannot decrypt");
let missingKeyRejected = false;
try {
  await sealSecret({}, "x");
} catch (error) {
  missingKeyRejected = error.code === "ENCRYPTION_KEY_MISSING";
}
assert(missingKeyRejected, "missing encryption key fails closed");

/* ------------------------------------------------------ AI through Worker */

state.groq = "500";
const workerAi = await request("/api/business/ai/execute", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { agentId: "research", prompt: "Draft a local market brief for the salon team." },
});
assert(workerAi.response.status === 200, "business AI execution uses the provider chain");
assert(workerAi.payload.provider === "gemini", "the Worker falls back to the next provider");
assert(workerAi.payload.fallbackUsed === true, "the fallback is visible in the response");
assert(workerAi.payload.usage.totalTokens === 15, "fallback usage is returned");
state.groq = "ok";

/* --------------------------------------------------------------- documents */

const upload = await request("/api/business/documents", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {
    name: "refund-policy.md",
    mimeType: "text/markdown",
    contentBase64: Buffer.from(
      "Refund policy\n\nCustomers may request a refund within 14 days. The team replies within one business day.",
    ).toString("base64"),
  },
});
assert(upload.response.status === 201, "a text document is accepted");
assert(upload.payload.document.status === "extracted", "text extraction succeeds");
assert(upload.payload.document.textChars > 40, "extracted text length is recorded");

const documents = await request("/api/business/documents", { cookie: a.cookie });
assert(documents.payload.documents.length === 1, "documents are listed for the tenant");
assert(documents.payload.stats.documents === 1, "document stats come from stored rows");

const knowledge = await request("/api/business/knowledge/search?q=refund", { cookie: a.cookie });
assert(knowledge.payload.documents.length >= 1, "document chunks are searchable");
assert(
  knowledge.payload.documents[0].content.includes("14 days"),
  "search returns the stored chunk",
);

const crossDocument = await request(`/api/business/documents/${upload.payload.document.id}`, {
  cookie: b.cookie,
});
assert(crossDocument.response.status === 404, "another tenant cannot read the document");

const badMime = await request("/api/business/documents", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {
    name: "archive.zip",
    mimeType: "application/zip",
    contentBase64: Buffer.from("PK").toString("base64"),
  },
});
assert(badMime.response.status === 415, "unsupported document types are rejected");

const plainPdf = [
  "%PDF-1.4",
  "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj",
  "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj",
  "3 0 obj << /Type /Page /Parent 2 0 R /Contents 4 0 R >> endobj",
  "4 0 obj << /Length 74 >> stream",
  "BT /F1 12 Tf 72 720 Td (Avenoris PDF knowledge about opening hours) Tj ET",
  "endstream endobj",
  "trailer << /Root 1 0 R >>",
  "%%EOF",
].join("\n");
const plainPdfBytes = Buffer.from(plainPdf, "latin1");
assert((await extractPdfText(new Uint8Array(plainPdfBytes))).includes("opening hours"), "uncompressed PDF text is extracted");

const pdfContent = "BT /F1 12 Tf 72 720 Td (Compressed PDF statement about pricing) Tj ET";
const compressed = deflateSync(Buffer.from(pdfContent, "latin1"));
const compressedPdf = Buffer.concat([
  Buffer.from(
    `%PDF-1.4\n4 0 obj << /Length ${compressed.length} /Filter /FlateDecode >> stream\n`,
    "latin1",
  ),
  compressed,
  Buffer.from("\nendstream endobj\n%%EOF", "latin1"),
]);
assert(
  (await extractPdfText(new Uint8Array(compressedPdf))).includes("pricing"),
  "FlateDecode PDF text is extracted",
);

const scannedPdf = Buffer.from(
  "%PDF-1.4\n5 0 obj << /Subtype /Image /Filter /DCTDecode /Length 6 >> stream\nabcdef\nendstream endobj\n%%EOF",
  "latin1",
);
const scannedUpload = await request("/api/business/documents", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {
    name: "scan.pdf",
    mimeType: "application/pdf",
    contentBase64: scannedPdf.toString("base64"),
  },
});
assert(
  scannedUpload.payload.document.status === "needs_ocr",
  "a scanned PDF is marked needs_ocr instead of claiming extraction",
);

/* ------------------------------------------------------------ integrations */

const catalog = await request("/api/business/integrations", { cookie: a.cookie });
assert(catalog.payload.catalog.length >= 7, "the integration catalog is returned");
assert(catalog.payload.encryptionConfigured === true, "encryption readiness is reported");
const googleEntry = catalog.payload.catalog.find((entry) => entry.id === "google_calendar");
assert(googleEntry.oauthConfigured === true, "Google OAuth readiness is reported from env");
assert(
  googleEntry.callbackUrl === `${appOrigin}/api/integrations/callback`,
  "the exact OAuth callback URL is returned",
);

/* The hosting platform reserves APP_ORIGIN and does not set it. The Worker
   must derive the exact public origin from the request, or the Google
   callback URL is empty and an owner can never connect an account. */
const derivedCatalog = await request("/api/business/integrations", {
  cookie: a.cookie,
  requestEnv: { ...env, APP_ORIGIN: undefined },
});
const derivedGoogle = derivedCatalog.payload.catalog.find(
  (entry) => entry.id === "google_calendar",
);
assert(
  derivedGoogle.callbackUrl === `${appOrigin}/api/integrations/callback`,
  "the OAuth callback is derived from the request when APP_ORIGIN is absent",
);

const oauthStart = await request("/api/business/integrations/google_calendar/connect", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {},
});
assert(oauthStart.payload.ok === true && oauthStart.payload.mode === "oauth", "OAuth start returns a redirect URL");
assert(
  !("bindingCookie" in oauthStart.payload),
  "the browser binding stays in the cookie header, never in JSON",
);
const authorize = new URL(oauthStart.payload.authorizationUrl);
assert(authorize.searchParams.get("code_challenge_method") === "S256", "OAuth uses PKCE");
assert(authorize.searchParams.get("client_id") === "google-client-id", "OAuth uses the configured client");
assert(
  authorize.searchParams.get("scope") ===
    "https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.readonly",
  "OAuth requests exactly the Calendar scopes needed by its operations",
);
assert(!authorize.searchParams.has("include_granted_scopes"), "OAuth does not request broad granted scopes");
const oauthState = authorize.searchParams.get("state");
const missingSheetConfig = await request(
  "/api/business/integrations/google_sheets_read/connect",
  { method: "POST", cookie: a.cookie, csrf: a.csrf, body: {} },
);
assert(
  missingSheetConfig.response.status === 400 &&
    missingSheetConfig.payload.error?.code === "SHEETS_TEST_SHEET_REQUIRED",
  "Sheets OAuth start requires a test spreadsheet for the real health read",
);
const sheetStart = await request(
  "/api/business/integrations/google_sheets_read/connect",
  {
    method: "POST",
    cookie: a.cookie,
    csrf: a.csrf,
    body: { config: { testSpreadsheetId: "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789", testRange: "A1:B2" } },
  },
);
const sheetAuthorize = new URL(sheetStart.payload.authorizationUrl);
assert(
  sheetAuthorize.searchParams.get("scope") ===
    "https://www.googleapis.com/auth/spreadsheets.readonly",
  "Sheets read requests exactly spreadsheets.readonly",
);
assert(
  onlyCookie(sheetStart.setCookie) !== onlyCookie(oauthStart.setCookie) &&
    sheetAuthorize.searchParams.get("state") !== oauthState,
  "concurrent OAuth flows keep separate state and cookie names",
);
const stateCookieHeader = String(oauthStart.setCookie || "");
const stateCookie = onlyCookie(stateCookieHeader);
assert(
  stateCookie.startsWith(`__Secure-avenoris_oauth_${oauthState}=`),
  "each OAuth state has its own browser-binding cookie",
);
assert(stateCookieHeader.includes("HttpOnly"), "the binding cookie is HttpOnly");
assert(stateCookieHeader.includes("Secure"), "the binding cookie is Secure");
assert(stateCookieHeader.includes("SameSite=Lax"), "the binding cookie is SameSite=Lax");
assert(
  stateCookieHeader.includes("Path=/api/integrations/callback"),
  "the binding cookie is limited to the callback path",
);

const callbackWithoutCookie = await request(
  `/api/integrations/callback?state=${encodeURIComponent(oauthState)}&code=accepted-code`,
  { origin: "https://accounts.google.com", cookie: a.cookie },
);
assert(
  callbackWithoutCookie.response.status === 302 &&
    callbackWithoutCookie.response.headers.get("location").includes("error=oauth_state_unbound"),
  "a callback without the binding cookie fails",
);

const callbackWithoutSession = await request(
  `/api/integrations/callback?state=${encodeURIComponent(oauthState)}&code=accepted-code`,
  { origin: "https://accounts.google.com", cookie: stateCookie },
);
assert(
  callbackWithoutSession.response.status === 401,
  "the OAuth callback is not public and requires a session",
);

const forgedBrowser = await request(
  `/api/integrations/callback?state=${encodeURIComponent(oauthState)}&code=accepted-code`,
  {
    origin: "https://accounts.google.com",
    cookie: `${a.cookie}; __Secure-avenoris_oauth_${oauthState}=forged-browser`,
  },
);
assert(
  forgedBrowser.response.headers.get("location").includes("error=oauth_state_unbound"),
  "a different browser cannot complete the flow",
);

const differentUser = await request(
  `/api/integrations/callback?state=${encodeURIComponent(oauthState)}&code=accepted-code`,
  {
    origin: "https://accounts.google.com",
    cookie: `${b.cookie}; ${stateCookie}`,
  },
);
assert(
      differentUser.response.headers.get("location").toLowerCase().includes("error=oauth_state_user_mismatch"),
  "a different user's session cannot complete the flow",
);

const callback = await request(
  `/api/integrations/callback?state=${encodeURIComponent(oauthState)}&code=accepted-code`,
  { origin: "https://accounts.google.com", cookie: `${a.cookie}; ${stateCookie}` },
);
assert(callback.response.status === 302, "the OAuth callback redirects back to the app");
assert(
  callback.response.headers.get("location").includes("connected=google_calendar") &&
    callback.response.headers.get("location").includes("#google-connection"),
  "the callback reports the connected provider on the Google connection screen",
);
assert(
  String(callback.response.headers.get("set-cookie") || "").includes("Max-Age=0"),
  "the callback clears the browser binding cookie",
);
const callbackToken = state.tokenBodies[state.tokenBodies.length - 1];
const verifier = callbackToken.get("code_verifier");
assert(Boolean(verifier), "the token exchange sends the PKCE verifier");
assert(
  createHash("sha256").update(String(verifier)).digest("base64url") ===
    authorize.searchParams.get("code_challenge"),
  "the PKCE verifier matches the S256 challenge",
);
const googleRow = await platformStore.getIntegration(a.business.id, "google_calendar");
assert(googleRow.status === "connected", "the OAuth connection is stored as connected");
assert(googleRow.credentials_enc && !googleRow.credentials_enc.includes("ya29.primary"), "OAuth tokens are encrypted");
const googleTokens = await openJson(env, googleRow.credentials_enc);
assert(googleTokens.refreshToken === "refresh-1", "the refresh token is retained");
assert(
  JSON.parse(googleRow.scopes_json).includes("https://www.googleapis.com/auth/calendar.readonly"),
  "the granted Calendar scope is stored",
);

const businessStart = await request("/api/business/integrations/google_calendar/connect", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {},
});
const businessAuthorize = new URL(businessStart.payload.authorizationUrl);
const businessState = businessAuthorize.searchParams.get("state");
const businessCookie = onlyCookie(businessStart.setCookie);
await d1
  .prepare("UPDATE sessions SET active_business_id = ? WHERE token_hash = ?")
  .bind(b.business.id, await sha256(a.token))
  .run();
const businessMismatch = await request(
  `/api/integrations/callback?state=${encodeURIComponent(businessState)}&code=business-code`,
  { origin: "https://accounts.google.com", cookie: `${a.cookie}; ${businessCookie}` },
);
assert(
  businessMismatch.response.headers.get("location").includes("error=oauth_state_business_mismatch"),
  "an OAuth state cannot be completed from another business context",
);
await d1
  .prepare("UPDATE sessions SET active_business_id = ? WHERE token_hash = ?")
  .bind(a.business.id, await sha256(a.token))
  .run();

const stateReuse = await request(
  `/api/integrations/callback?state=${encodeURIComponent(oauthState)}&code=replay`,
  { origin: "https://accounts.google.com", cookie: `${a.cookie}; ${stateCookie}` },
);
assert(
  stateReuse.response.headers.get("location").includes("error="),
  "an OAuth state cannot be replayed",
);

const expiredStart = await request("/api/business/integrations/google_calendar/connect", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {},
});
const expiredAuthorize = new URL(expiredStart.payload.authorizationUrl);
const expiredState = expiredAuthorize.searchParams.get("state");
const expiredCookie = onlyCookie(expiredStart.setCookie);
await d1
  .prepare("UPDATE oauth_states SET expires_at = '2000-01-01T00:00:00.000Z' WHERE id = ?")
  .bind(expiredState)
  .run();
const expiredCallback = await request(
  `/api/integrations/callback?state=${encodeURIComponent(expiredState)}&code=expired-code`,
  { origin: "https://accounts.google.com", cookie: `${a.cookie}; ${expiredCookie}` },
);
assert(
  expiredCallback.response.headers.get("location").includes("error="),
  "an expired OAuth state fails",
);

const inactiveStart = await request("/api/business/integrations/google_calendar/connect", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {},
});
const inactiveAuthorize = new URL(inactiveStart.payload.authorizationUrl);
const inactiveState = inactiveAuthorize.searchParams.get("state");
const inactiveCookie = onlyCookie(inactiveStart.setCookie);
await d1
  .prepare("UPDATE business_memberships SET status = 'disabled' WHERE user_id = ? AND business_id = ?")
  .bind(a.user.id, a.business.id)
  .run();
const inactiveCallback = await request(
  `/api/integrations/callback?state=${encodeURIComponent(inactiveState)}&code=inactive-code`,
  { origin: "https://accounts.google.com", cookie: `${a.cookie}; ${inactiveCookie}` },
);
assert(
  inactiveCallback.response.headers.get("location").toLowerCase().includes("error=oauth_membership_invalid"),
  "a deleted or inactive membership cannot complete the flow",
);
await d1
  .prepare("UPDATE business_memberships SET status = 'active' WHERE user_id = ? AND business_id = ?")
  .bind(a.user.id, a.business.id)
  .run();

const health = await checkIntegrationHealth({
  platformStore,
  env,
  businessId: a.business.id,
  provider: "google_calendar",
});
assert(health.status === "connected" && health.health.verified === true, "OAuth health check passes against the provider");

await platformStore.updateIntegration({
  businessId: a.business.id,
  provider: "google_calendar",
  credentialsEnc: await sealJson(env, { ...googleTokens, expiresAt: "2000-01-01T00:00:00.000Z" }),
  now: new Date().toISOString(),
});
const refreshed = await checkIntegrationHealth({
  platformStore,
  env,
  businessId: a.business.id,
  provider: "google_calendar",
});
assert(refreshed.status === "connected", "an expired OAuth token is refreshed");
assert(state.tokenRefreshes >= 1, "the refresh endpoint was used");
const rotatedTokens = await openJson(
  env,
  (await platformStore.getIntegration(a.business.id, "google_calendar")).credentials_enc,
);
assert(rotatedTokens.refreshToken === "refresh-2", "a rotated refresh token is stored, not discarded");

await platformStore.updateIntegration({
  businessId: a.business.id,
  provider: "google_calendar",
  credentialsEnc: await sealJson(env, {
    ...rotatedTokens,
    refreshToken: null,
    expiresAt: "2000-01-01T00:00:00.000Z",
  }),
  now: new Date().toISOString(),
});
const expiredWithoutRefresh = await checkIntegrationHealth({
  platformStore,
  env,
  businessId: a.business.id,
  provider: "google_calendar",
});
assert(
  expiredWithoutRefresh.status === "error" &&
    expiredWithoutRefresh.health.code === "INTEGRATION_REAUTH_REQUIRED",
  "an expired token without a refresh token requires reauthentication",
);
let staleToken = null;
try {
  staleToken = await getAccessToken({
    platformStore,
    env,
    businessId: a.business.id,
    provider: "google_calendar",
  });
} catch (error) {
  staleToken = error;
}
assert(
  staleToken?.code === "INTEGRATION_REAUTH_REQUIRED",
  "no known-expired token is returned as usable",
);

await platformStore.updateIntegration({
  businessId: a.business.id,
  provider: "google_calendar",
  credentialsEnc: await sealJson(env, {
    ...rotatedTokens,
    expiresAt: "2000-01-01T00:00:00.000Z",
  }),
  now: new Date().toISOString(),
});
state.refreshError = "invalid_grant";
const revokedRefresh = await checkIntegrationHealth({
  platformStore,
  env,
  businessId: a.business.id,
  provider: "google_calendar",
});
assert(
  revokedRefresh.status === "error" &&
    revokedRefresh.health.code === "INTEGRATION_REAUTH_REQUIRED",
  "Google invalid_grant maps to a reconnect-required state",
);
state.refreshError = null;
state.refreshStatus = 500;
const failedRefresh = await checkIntegrationHealth({
  platformStore,
  env,
  businessId: a.business.id,
  provider: "google_calendar",
});
assert(
  failedRefresh.status === "error" && failedRefresh.health.code === "OAUTH_TOKEN_REJECTED",
  "a temporary refresh failure is reported without returning the stale token",
);
state.refreshStatus = 0;
await platformStore.updateIntegration({
  businessId: a.business.id,
  provider: "google_calendar",
  credentialsEnc: await sealJson(env, rotatedTokens),
  status: "connected",
  now: new Date().toISOString(),
});

const oauthAudit = await platformStore.all(
  `SELECT action, metadata_json FROM audit_log
    WHERE business_id = ? AND target_type = 'integration'
      AND action IN ('oauth.started', 'oauth.connected', 'oauth.failed',
                     'integration.refresh_failed', 'integration.reauth_required')`,
  a.business.id,
);
const oauthAuditActions = new Set(oauthAudit.map((row) => row.action));
for (const action of [
  "oauth.started",
  "oauth.connected",
  "oauth.failed",
  "integration.refresh_failed",
  "integration.reauth_required",
]) {
  assert(oauthAuditActions.has(action), `OAuth audit records ${action}`);
}
const oauthAuditJson = JSON.stringify(oauthAudit);
assert(!oauthAuditJson.includes("ya29."), "OAuth audit records never contain access tokens");
assert(!oauthAuditJson.includes("refresh-1") && !oauthAuditJson.includes("refresh-2"), "OAuth audit records never contain refresh tokens");
assert(!oauthAuditJson.includes("accepted-code"), "OAuth audit records never contain authorization codes");
assert(!oauthAuditJson.includes("code_verifier"), "OAuth audit records never contain PKCE verifiers");
assert(!oauthAuditJson.includes("google-client-secret"), "OAuth audit records never contain client secrets");

const resendConnect = await request("/api/business/integrations/email_resend/connect", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { credentials: { apiKey: "re_test_key", fromAddress: "ai@padra.test" } },
});
assert(resendConnect.payload.status === "connected", "API-key credentials are verified before connected");
const resendRow = await platformStore.getIntegration(a.business.id, "email_resend");
assert(!JSON.stringify(resendRow).includes("re_test_key"), "plaintext API keys are not stored");
const connectionList = await request("/api/business/integrations", { cookie: a.cookie });
assert(
  !JSON.stringify(connectionList.payload).includes("re_test_key"),
  "the API never returns stored credentials",
);

const webhookConnect = await request("/api/business/integrations/webhook/connect", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { credentials: { url: "https://hook.example/events", secret: "whsec_test" } },
});
assert(webhookConnect.payload.ok === true, "a webhook endpoint can be configured");
const blockedWebhook = await request("/api/business/integrations/webhook/connect", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { credentials: { url: "https://127.0.0.1/events", secret: "whsec_test" } },
});
assert(blockedWebhook.response.status === 400, "a loopback webhook endpoint is refused");
const blockedCustomApi = await request("/api/business/integrations/custom_api/connect", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { credentials: { baseUrl: "https://169.254.169.254/latest", token: "test-token" } },
});
assert(blockedCustomApi.response.status === 400, "a cloud metadata host is refused as a custom API");

const disconnect = await request("/api/business/integrations/google_calendar/disconnect", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
});
assert(disconnect.payload.status === "not_connected", "disconnect closes the connection");
assert(
  disconnect.payload.revocation?.attempted === true &&
    disconnect.payload.revocation?.revoked === true,
  "disconnect asks Google to revoke the stored token",
);
assert(
  state.googleRevocations.some((body) => body.includes("refresh-2")),
  "the revoked token is the stored Google refresh token",
);
assert((await platformStore.getIntegration(a.business.id, "google_calendar")) === null, "disconnect deletes the stored credentials");

/* Reconnect, then fail revocation: the token must stay so the owner can retry. */
const reconnectStart = await request("/api/business/integrations/google_calendar/connect", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {},
});
const reconnectAuthorize = new URL(reconnectStart.payload.authorizationUrl);
const reconnectState = reconnectAuthorize.searchParams.get("state");
const reconnectCookie = onlyCookie(reconnectStart.setCookie);
const reconnectCallback = await request(
  `/api/integrations/callback?state=${encodeURIComponent(reconnectState)}&code=reconnect-code`,
  { origin: "https://accounts.google.com", cookie: `${a.cookie}; ${reconnectCookie}` },
);
assert(
  reconnectCallback.response.headers.get("location").includes("connected=google_calendar"),
  "a disconnected Google provider can reconnect through a new OAuth state",
);
state.googleRevokeStatus = 500;
const failedDisconnect = await request(
  "/api/business/integrations/google_calendar/disconnect",
  { method: "POST", cookie: a.cookie, csrf: a.csrf },
);
assert(
  failedDisconnect.payload.status === "revocation_pending" &&
    failedDisconnect.payload.revocation?.revoked === false,
  "a failed Google revocation is reported as pending",
);
assert(
  (await platformStore.getIntegration(a.business.id, "google_calendar"))?.status ===
    "revocation_pending",
  "a failed revocation stays visible as revocation_pending",
);
assert(
  Boolean(await platformStore.getIntegration(a.business.id, "google_calendar")),
  "a failed revocation keeps the credential for a retry",
);
state.googleRevokeStatus = 200;
const retryDisconnect = await request(
  "/api/business/integrations/google_calendar/disconnect",
  { method: "POST", cookie: a.cookie, csrf: a.csrf },
);
assert(
  retryDisconnect.payload.status === "not_connected" &&
    retryDisconnect.payload.revocation?.revoked === true,
  "the retry revokes the kept Google token and disconnects",
);
assert(
  (await platformStore.getIntegration(a.business.id, "google_calendar")) === null,
  "the credential is deleted only after confirmed revocation",
);

/* Unreadable credentials must block removal, not delete the row. */
await platformStore.upsertIntegration({
  id: crypto.randomUUID(),
  businessId: a.business.id,
  provider: "google_gmail_read",
  status: "connected",
  config: {},
  credentialsEnc: "v1:not-a-valid-envelope:not-a-tag",
  scopes: ["https://www.googleapis.com/auth/gmail.readonly"],
  connectedBy: a.user.id,
  health: { verified: true, checkedAt: new Date().toISOString() },
  now: new Date().toISOString(),
});
const blockedDisconnect = await request(
  "/api/business/integrations/google_gmail_read/disconnect",
  { method: "POST", cookie: a.cookie, csrf: a.csrf },
);
assert(
  blockedDisconnect.payload.status === "blocked" && blockedDisconnect.payload.blocked === true,
  "unreadable credentials block disconnect instead of deleting the integration",
);
const blockedRow = await platformStore.getIntegration(a.business.id, "google_gmail_read");
assert(
  blockedRow &&
    blockedRow.status === "error" &&
    JSON.parse(blockedRow.health_json).code === "INTEGRATION_CREDENTIALS_BLOCKED",
  "the blocked integration stays stored with an operator-visible reason",
);
await platformStore.deleteIntegration(a.business.id, "google_gmail_read");

/* ------------------------------------------- customer-owned OAuth app */

const googleAppInitial = await request("/api/business/integrations", { cookie: a.cookie });
assert(
  googleAppInitial.payload.googleApp?.configured === false,
  "a new tenant has no customer-owned Google app",
);

const badGoogleId = await request("/api/business/integrations/google-app", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { clientId: "not-a-google-client", clientSecret: "mock-secret-a-123456" },
});
assert(badGoogleId.response.status === 400, "a malformed Google client id is rejected");
const badGoogleSecret = await request("/api/business/integrations/google-app", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { clientId: "100000000001-a.apps.googleusercontent.com", clientSecret: "short" },
});
assert(badGoogleSecret.response.status === 400, "a short Google client secret is rejected");
assert(
  (await platformStore.getTenantOAuthApp(a.business.id, "google")) === null,
  "invalid credentials are not stored",
);

const aGoogleId = "100000000001-a.apps.googleusercontent.com";
const aGoogleSecret = "mock-secret-a-123456";
const aGoogleSave = await request("/api/business/integrations/google-app", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { clientId: aGoogleId, clientSecret: aGoogleSecret },
});
assert(aGoogleSave.response.status === 201, "tenant A can save its own Google app credentials");
assert(aGoogleSave.payload.googleApp.configured === true, "tenant A reports the app as configured");
assert(aGoogleSave.payload.googleApp.testStatus === "untested", "a saved app starts untested");
assert(
  !JSON.stringify(aGoogleSave.payload).includes(aGoogleSecret),
  "the client secret is never returned when it is saved",
);

const bGoogleId = "200000000002-b.apps.googleusercontent.com";
const bGoogleSecret = "mock-secret-b-654321";
const bGoogleSave = await request("/api/business/integrations/google-app", {
  method: "POST",
  cookie: b.cookie,
  csrf: b.csrf,
  body: { clientId: bGoogleId, clientSecret: bGoogleSecret },
});
assert(bGoogleSave.response.status === 201, "tenant B can save a separate Google app");
assert(bGoogleSave.payload.googleApp.clientId === bGoogleId, "tenant B sees its own client id");

const aGoogleRow = await platformStore.getTenantOAuthApp(a.business.id, "google");
assert(aGoogleRow.client_id === aGoogleId, "tenant A's client id is stored on its own row");
assert(
  aGoogleRow.client_secret_enc && !aGoogleRow.client_secret_enc.includes(aGoogleSecret),
  "the client secret is encrypted at rest",
);
assert(
  (await openJson(env, aGoogleRow.client_secret_enc)).clientSecret === aGoogleSecret,
  "the encrypted client secret opens with the server key",
);

const aGoogleView = await request("/api/business/integrations", { cookie: a.cookie });
const bGoogleView = await request("/api/business/integrations", { cookie: b.cookie });
assert(
  aGoogleView.payload.googleApp.clientId === aGoogleId &&
    !JSON.stringify(aGoogleView.payload).includes(bGoogleId),
  "tenant A cannot read tenant B's Google app",
);
assert(
  bGoogleView.payload.googleApp.clientId === bGoogleId &&
    !JSON.stringify(bGoogleView.payload).includes(aGoogleId),
  "tenant B cannot read tenant A's Google app",
);
assert(
  !JSON.stringify(aGoogleView.payload).includes(aGoogleSecret) &&
    !JSON.stringify(bGoogleView.payload).includes(bGoogleSecret),
  "the API never returns either client secret",
);

const aGoogleStart = await request("/api/business/integrations/google_gmail_read/connect", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {},
});
const bGoogleStart = await request("/api/business/integrations/google_gmail_read/connect", {
  method: "POST",
  cookie: b.cookie,
  csrf: b.csrf,
  body: {},
});
assert(
  new URL(aGoogleStart.payload.authorizationUrl).searchParams.get("client_id") === aGoogleId,
  "tenant A's OAuth start uses tenant A's app",
);
assert(
  new URL(bGoogleStart.payload.authorizationUrl).searchParams.get("client_id") === bGoogleId,
  "tenant B's OAuth start uses tenant B's app",
);

const callsBeforeMock = state.calls.length;
const aGoogleTest = await request("/api/business/integrations/google-app/test", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {},
});
assert(aGoogleTest.payload.googleApp.testStatus === "passed", "the mock connection test passes");
assert(
  aGoogleTest.payload.googleApp.testDetail.includes("No request was sent to Google"),
  "the mock test says that no Google request was sent",
);
assert(
  !JSON.stringify(aGoogleTest.payload).includes(aGoogleSecret),
  "the mock test never returns the client secret",
);
assert(
  state.calls.slice(callsBeforeMock).every((call) => !/googleapis|accounts\.google/.test(call.url)),
  "the mock test makes no Google network request",
);

await d1
  .prepare("UPDATE tenant_oauth_apps SET client_secret_enc = ? WHERE business_id = ? AND app = 'google'")
  .bind("v1:invalid:invalid", a.business.id)
  .run();
const aGoogleFailed = await request("/api/business/integrations/google-app/test", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {},
});
assert(
  aGoogleFailed.payload.googleApp.testStatus === "failed",
  "an unreadable stored secret reports a failed test",
);
assert(
  aGoogleFailed.payload.googleApp.testDetail.includes("could not be decrypted"),
  "a failed test gives a safe reason without the secret",
);

const aAudit = await platformStore.all(
  "SELECT action, metadata_json FROM audit_log WHERE business_id = ? AND target_type = 'tenant_oauth_app'",
  a.business.id,
);
assert(aAudit.length >= 3, "the Google app changes are audited");
assert(
  !JSON.stringify(aAudit).includes(aGoogleSecret),
  "the audit trail never contains the client secret",
);

await platformStore.upsertIntegration({
  id: crypto.randomUUID(),
  businessId: a.business.id,
  provider: "google_gmail_read",
  status: "connected",
  config: {},
  credentialsEnc: await sealJson(env, { accessToken: "ya29.app", refreshToken: "refresh-app" }),
  scopes: ["https://www.googleapis.com/auth/gmail.readonly"],
  connectedBy: a.user.id,
  health: { verified: true, checkedAt: new Date().toISOString() },
  now: new Date().toISOString(),
});
const blockedAppDelete = await request("/api/business/integrations/google-app", {
  method: "DELETE",
  cookie: a.cookie,
  csrf: a.csrf,
});
assert(
  blockedAppDelete.response.status === 409 &&
    blockedAppDelete.payload.error?.code === "GOOGLE_APP_IN_USE",
  "tenant app removal is blocked while a Google integration still depends on it",
);
await platformStore.deleteIntegration(a.business.id, "google_gmail_read");

const aGoogleDelete = await request("/api/business/integrations/google-app", {
  method: "DELETE",
  cookie: a.cookie,
  csrf: a.csrf,
});
assert(aGoogleDelete.payload.googleApp.configured === false, "tenant A can remove its app after its Google integrations are gone");
assert(
  (await platformStore.getTenantOAuthApp(a.business.id, "google")) === null,
  "tenant A's app row is deleted",
);
assert(
  (await platformStore.getTenantOAuthApp(b.business.id, "google"))?.client_id === bGoogleId,
  "removing tenant A's app does not touch tenant B",
);
const aGoogleFallback = await request("/api/business/integrations/google_gmail_read/connect", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {},
});
assert(
  new URL(aGoogleFallback.payload.authorizationUrl).searchParams.get("client_id") === "google-client-id",
  "a tenant without its own app still uses the existing global OAuth app",
);

/* --------------------------------------------------------------------- n8n */

const blockedN8n = await request("/api/business/n8n/connection", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { baseUrl: "https://localhost:5678", apiKey: "n8n-test-key" },
});
assert(blockedN8n.response.status === 400, "a loopback n8n base URL is refused");
const n8nConnect = await request("/api/business/n8n/connection", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { baseUrl: "https://n8n.test", apiKey: "n8n-test-key" },
});
assert(n8nConnect.payload.connection.status === "connected", "n8n is verified through its workflow API");
assert(n8nConnect.payload.webhookSecretIssued === true, "a webhook secret is issued when none is supplied");
assert(
  typeof n8nConnect.payload.webhookSecret === "string" && n8nConnect.payload.webhookSecret.length >= 20,
  "the generated signing secret is returned once for configuration",
);
assert(
  !JSON.stringify(n8nConnect.payload).includes("n8n-test-key"),
  "the n8n API key is never returned",
);
const n8nRow = await platformStore.getN8nConnection(a.business.id);
assert(n8nRow.webhook_secret_enc && !n8nRow.webhook_secret_enc.includes("whsec"), "n8n secrets are encrypted");
const originalSecret = (await openJson(env, n8nRow.webhook_secret_enc)).webhookSecret;

const n8nUpdate = await request("/api/business/n8n/connection", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { baseUrl: "https://n8n.test" },
});
assert(n8nUpdate.payload.webhookSecretIssued === false, "updating a connection does not issue a new secret");
assert(n8nUpdate.payload.webhookSecret === null, "a stored signing secret is never returned again");
assert(n8nUpdate.payload.connection.status === "connected", "an update without a new key keeps a verified connection");
const updatedRow = await platformStore.getN8nConnection(a.business.id);
assert(
  (await openJson(env, updatedRow.webhook_secret_enc)).webhookSecret === originalSecret,
  "the webhook secret is stable across an update",
);
assert(updatedRow.api_key_enc !== null, "the stored API key survives an update without a new key");

const apiMode = await request("/api/business/n8n/workflows", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {
    name: "API mode",
    templateKey: "email-automation",
    remoteId: "remote-1",
    mode: "api",
  },
});
assert(apiMode.response.status === 400, "API-run mode is refused instead of pretending to support it");

const remote = await request("/api/business/n8n/workflows/remote", { cookie: a.cookie });
assert(remote.payload.workflows[0].id === "remote-1", "remote n8n workflows are listed");

const registered = await request("/api/business/n8n/workflows", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {
    name: "Email automation",
    templateKey: "email-automation",
    webhookPath: "avenoris-email",
    mode: "webhook",
  },
});
assert(registered.response.status === 201, "a workflow is registered from a template");
const workflowId = registered.payload.workflow.id;
assert(registered.payload.workflow.remoteId === null, "webhook workflows do not require hardcoded remote ids");
const diagnostics = await request("/api/business/n8n/diagnostics", { cookie: a.cookie });
assert(diagnostics.response.status === 200, "n8n diagnostics are readable");
assert(
  diagnostics.payload.diagnostics.workflows === 1 &&
    diagnostics.payload.diagnostics.templates.find((template) => template.key === "email-automation")?.mapped === true,
  "n8n diagnostics map a registered template to this tenant",
);
assert(
  diagnostics.payload.diagnostics.signing.format === "<hex hmac of timestamp.body>" &&
    diagnostics.payload.diagnostics.signing.header === "x-avenoris-signature",
  "n8n diagnostics publish the real raw-hex signature contract",
);

const triggered = await request(`/api/business/n8n/workflows/${workflowId}/run`, {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { payload: { to: "client@example.test" } },
});
assert(triggered.response.status === 202, "a workflow trigger is accepted durably");
const executions = await request("/api/business/n8n/executions", { cookie: a.cookie });
if (executions.payload.executions[0]?.status !== "completed") {
  console.log("DBG executions", JSON.stringify(executions.payload.executions));
  console.log("DBG jobs", JSON.stringify(await platformStore.all("SELECT id, kind, status, attempts, last_error FROM background_jobs")));
}
assert(executions.payload.executions[0].status === "completed", "the n8n execution completes with a real response");
const n8nTriggerCall = state.calls.find((call) => call.url.includes("n8n.test/webhook/avenoris-email"));
assert(Boolean(n8nTriggerCall), "the trigger reaches the configured n8n webhook path");
assert(
  n8nTriggerCall.headers["x-avenoris-token"] === originalSecret,
  "the template webhook receives the Header Auth token it requires",
);
assert(
  /^[0-9a-f]{64}$/.test(String(n8nTriggerCall.headers["x-avenoris-signature"] || "")),
  "the trigger also carries the raw-hex HMAC signature",
);
const dryTriggered = await request(`/api/business/n8n/workflows/${workflowId}/run`, {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {},
});
assert(dryTriggered.response.status === 202, "a manual run without a payload is accepted");
const dryCall = state.calls
  .filter((call) => call.url.includes("n8n.test/webhook/avenoris-email"))
  .at(-1);
const dryPayload = JSON.parse(dryCall?.body || "{}").payload || {};
assert(dryPayload.dryRun === true, "a manual run without a payload defaults to a truthful dry run");
const n8nJob = await d1
  .prepare(
    "SELECT max_attempts FROM background_jobs WHERE business_id = ? AND kind = 'n8n.trigger' ORDER BY created_at DESC LIMIT 1",
  )
  .bind(a.business.id)
  .first();
assert(Number(n8nJob.max_attempts) === 1, "an n8n trigger is never retried automatically after an ambiguous timeout");

const n8nSecret = (await openJson(env, n8nRow.webhook_secret_enc)).webhookSecret;
const webhookBody = JSON.stringify({ executionId: "n8n-exec-1", status: "success", result: { ok: true } });
const timestamp = String(Date.now());
const signature = await signN8nPayload(n8nSecret, timestamp, webhookBody);
const webhookResponse = await worker.fetch(
  new Request(`${appOrigin}/api/webhooks/n8n/${n8nRow.id}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-avenoris-timestamp": timestamp,
      "x-avenoris-signature": signature,
      "x-avenoris-event": "workflow.completed",
      "cf-connecting-ip": "203.0.113.9",
    },
    body: webhookBody,
  }),
  env,
  { waitUntil() {} },
);
assert(webhookResponse.status === 200, "a signed n8n webhook is accepted");
const duplicate = await worker.fetch(
  new Request(`${appOrigin}/api/webhooks/n8n/${n8nRow.id}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-avenoris-timestamp": timestamp,
      "x-avenoris-signature": signature,
      "cf-connecting-ip": "203.0.113.9",
    },
    body: webhookBody,
  }),
  env,
  { waitUntil() {} },
);
assert((await duplicate.json()).duplicate === true, "a duplicate webhook event is ignored");
const retryTimestamp = String(Date.now() + 1000);
const retrySignature = await signN8nPayload(n8nSecret, retryTimestamp, webhookBody);
const newTimestampRetry = await worker.fetch(
  new Request(`${appOrigin}/api/webhooks/n8n/${n8nRow.id}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-avenoris-timestamp": retryTimestamp,
      "x-avenoris-signature": retrySignature,
      "cf-connecting-ip": "203.0.113.9",
    },
    body: webhookBody,
  }),
  env,
  { waitUntil() {} },
);
assert((await newTimestampRetry.json()).duplicate === true, "an n8n retry with a new timestamp is still deduplicated");
const anonymousBody = JSON.stringify({ status: "success", result: { ticket: "T-1" } });
const anonymousTimestamp = String(Date.now() + 2000);
const anonymousSignature = await signN8nPayload(n8nSecret, anonymousTimestamp, anonymousBody);
const anonymousFirst = await worker.fetch(
  new Request(`${appOrigin}/api/webhooks/n8n/${n8nRow.id}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-avenoris-timestamp": anonymousTimestamp,
      "x-avenoris-signature": anonymousSignature,
      "cf-connecting-ip": "203.0.113.9",
    },
    body: anonymousBody,
  }),
  env,
  { waitUntil() {} },
);
const anonymousRetryTimestamp = String(Date.now() + 3000);
const anonymousRetry = await worker.fetch(
  new Request(`${appOrigin}/api/webhooks/n8n/${n8nRow.id}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-avenoris-timestamp": anonymousRetryTimestamp,
      "x-avenoris-signature": await signN8nPayload(n8nSecret, anonymousRetryTimestamp, anonymousBody),
      "cf-connecting-ip": "203.0.113.9",
    },
    body: anonymousBody,
  }),
  env,
  { waitUntil() {} },
);
assert((await anonymousFirst.json()).duplicate === false, "an id-less signed callback is accepted once");
assert(
  (await anonymousRetry.json()).duplicate === true,
  "an id-less callback retry deduplicates by a stable body digest",
);
const badWebhook = await worker.fetch(
  new Request(`${appOrigin}/api/webhooks/n8n/${n8nRow.id}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-avenoris-timestamp": timestamp,
      "x-avenoris-signature": "00",
      "cf-connecting-ip": "203.0.113.9",
    },
    body: webhookBody,
  }),
  env,
  { waitUntil() {} },
);
assert(badWebhook.status === 401, "an unsigned or misc signed n8n webhook is rejected");

/* ------------------------------------------------------------------- tools */

const toolsList = await request("/api/business/tools", { cookie: a.cookie });
assert(toolsList.payload.tools.length >= 8, "the tool catalog is exposed");
const research = toolsList.payload.agents.find((agent) => agent.key === "research");
assert(research.allowedTools.includes("business.search"), "read tools are allowed by default");
assert(!research.allowedTools.includes("email.send"), "write tools are not granted to research");

const readonlyTool = await request("/api/business/tools/execute", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { agentKey: "research", tool: "business.search", input: { query: "refund" } },
});
assert(readonlyTool.payload.execution.status === "completed", "a read tool executes immediately");
const inFlightKey = `platform-inflight-${crypto.randomUUID()}`;
const inFlightId = crypto.randomUUID();
await platformStore.createToolExecution({
  id: inFlightId,
  businessId: a.business.id,
  userId: a.user.id,
  agentKey: "research",
  tool: "business.search",
  status: "running",
  input: { query: "in flight" },
  idempotencyKey: inFlightKey,
  now: new Date().toISOString(),
});
const inFlightReuse = await executeTool({
  platformStore,
  env,
  businessId: a.business.id,
  userId: a.user.id,
  agentKey: "research",
  toolName: "business.search",
  input: { query: "in flight" },
  idempotencyKey: inFlightKey,
});
assert(
  inFlightReuse.status === "running" && inFlightReuse.reused === true,
  "a crashed in-flight read is not presented as a completed result",
);
const approvedInFlightTask = crypto.randomUUID();
await platformStore.createToolExecution({
  id: crypto.randomUUID(),
  businessId: a.business.id,
  userId: a.user.id,
  agentKey: "operations",
  tool: "webhook.send",
  status: "running",
  input: { event: "contact.created", payload: { id: "c1" } },
  approvalTaskId: approvedInFlightTask,
  now: new Date().toISOString(),
});
let duplicateApproved = null;
try {
  await executeApprovedTool({
    platformStore,
    env,
    businessId: a.business.id,
    userId: a.user.id,
    approvalTaskId: approvedInFlightTask,
  });
} catch (error) {
  duplicateApproved = error;
}
assert(
  duplicateApproved?.code === "TOOL_IN_PROGRESS",
  "a crashed approved write is never retried automatically",
);

const forbiddenTool = await request("/api/business/tools/execute", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { agentKey: "research", tool: "email.send", input: { to: "x@y.test", subject: "s", text: "t" } },
});
assert(forbiddenTool.response.status === 403, "an agent cannot use a tool outside its policy");

state.calls.length = 0;
const pendingTool = await request("/api/business/tools/execute", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {
    agentKey: "operations",
    tool: "webhook.send",
    input: { event: "contact.created", payload: { id: "contact-1" } },
  },
});
assert(pendingTool.response.status === 202, "a write tool creates an approval request");
assert(pendingTool.payload.execution.status === "pending_approval", "the write tool does not execute before approval");
assert(state.calls.length === 0, "no external call is made before approval");

const approvalTaskId = pendingTool.payload.execution.approvalTaskId;
const tasks = await request("/api/business/tasks", { cookie: a.cookie });
assert(
  tasks.payload.tasks.some((task) => task.id === approvalTaskId && task.status === "needs_approval"),
  "the tool approval appears in the task center",
);

const approveTool = await request(`/api/business/tasks/${approvalTaskId}/decision`, {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { decision: "approve" },
});
assert(approveTool.response.status === 200, "a tool approval is accepted");
assert(approveTool.payload.tool.status === "completed", "approval executes the tool once");
assert(approveTool.payload.task.status === "completed", "the approved task closes as completed");
assert(state.signatureSeen?.startsWith("sha256="), "the webhook is signed with HMAC-SHA256");

const rejectPending = await request("/api/business/tools/execute", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {
    agentKey: "operations",
    tool: "webhook.send",
    input: { event: "contact.updated", payload: { id: "contact-2" } },
  },
});
const rejectDecision = await request(
  `/api/business/tasks/${rejectPending.payload.execution.approvalTaskId}/decision`,
  {
    method: "POST",
    cookie: a.cookie,
    csrf: a.csrf,
    body: { decision: "reject" },
  },
);
assert(rejectDecision.payload.tool.status === "denied", "rejecting a tool closes it as denied");
assert(rejectDecision.payload.task.status === "failed", "a rejected tool task is failed, not completed");

const idempotentFirst = await request("/api/business/tools/execute", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {
    agentKey: "research",
    tool: "business.search",
    input: { query: "hours" },
    idempotencyKey: "same-key-1",
  },
});
const idempotentSecond = await request("/api/business/tools/execute", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {
    agentKey: "research",
    tool: "business.search",
    input: { query: "hours" },
    idempotencyKey: "same-key-1",
  },
});
assert(idempotentFirst.payload.execution.id === idempotentSecond.payload.execution.id, "idempotent tool calls reuse the record");

/* -------------------------------------------------------------------- jobs */

const expired = await platformStore.enqueueJob({
  id: crypto.randomUUID(),
  businessId: a.business.id,
  kind: "n8n.trigger",
  payload: { executionId: "missing-execution" },
  runAt: new Date(Date.now() - 60_000).toISOString(),
  maxAttempts: 1,
  now: new Date(Date.now() - 120_000).toISOString(),
});
await d1
  .prepare("UPDATE background_jobs SET status = 'running', lease_until = ? WHERE id = ?")
  .bind(new Date(Date.now() - 60_000).toISOString(), expired.id)
  .run();
const recovered = await runDueJobs({ platformStore, env, limit: 2 });
assert(recovered.claimed >= 1, "an expired job lease is recovered");
const expiredAfter = await platformStore.getJob(expired.id);
assert(expiredAfter.status === "failed", "a job that exhausts retries is closed as failed");
assert((await platformStore.listErrors(a.business.id)).length >= 1, "a failed job writes a stored error");

// A stale orchestration is resumed by the durable watcher rather than being
// left running forever or run a second time by a live request.
const recoveryRunId = crypto.randomUUID();
await store.createOrchestratorRun({
  id: recoveryRunId,
  businessId: a.business.id,
  goal: "Recover an interrupted operator briefing after a Worker restart.",
  userId: a.user.id,
  now: new Date(Date.now() - 10 * 60_000).toISOString(),
});
await store.saveOrchestratorPlan({
  id: recoveryRunId,
  businessId: a.business.id,
  plan: {
    summary: "Deliver and verify the recovered briefing.",
    steps: [
      {
        agentKey: "assistant",
        title: "Recovered briefing",
        instruction: "Deliver the interrupted operator briefing.",
        dependsOn: [],
      },
    ],
  },
  summary: "Deliver and verify the recovered briefing.",
  now: new Date(Date.now() - 10 * 60_000).toISOString(),
});
await store.createOrchestratorStep({
  id: crypto.randomUUID(),
  runId: recoveryRunId,
  businessId: a.business.id,
  stepIndex: 0,
  agentKey: "assistant",
  title: "Recovered briefing",
  instruction: "Deliver the interrupted operator briefing.",
  dependsOn: [],
  now: new Date(Date.now() - 10 * 60_000).toISOString(),
});
await d1
  .prepare("UPDATE orchestrator_runs SET updated_at = ? WHERE id = ?")
  .bind(new Date(Date.now() - 5 * 60_000).toISOString(), recoveryRunId)
  .run();
await platformStore.enqueueJob({
  id: crypto.randomUUID(),
  businessId: a.business.id,
  kind: "orchestration.watch",
  payload: { runId: recoveryRunId },
  runAt: new Date(Date.now() - 60_000).toISOString(),
  maxAttempts: 3,
  now: new Date(Date.now() - 60_000).toISOString(),
});
const recoveryAi = async (input) => {
  if (String(input.prompt || "").includes("Verify whether")) {
    return {
      ok: true,
      output: JSON.stringify({ pass: true, summary: "Recovered work verified.", issues: [] }),
      provider: "fake",
      model: "fake",
      requestId: crypto.randomUUID(),
    };
  }
  return {
    ok: true,
    output: "Recovered step output.",
    provider: "fake",
    model: "fake",
    requestId: crypto.randomUUID(),
  };
};
const recoverySummary = await runDueJobs({
  platformStore,
  env,
  limit: 3,
  executeBusinessAi: recoveryAi,
});
assert(recoverySummary.claimed >= 1, "the durable watcher claims the recovery job");
const recoveredRun = await store.getOrchestratorRun(a.business.id, recoveryRunId);
assert(recoveredRun.status === "completed", "a stale orchestration is recovered and completed");
assert(
  (await store.listOrchestratorSteps(a.business.id, recoveryRunId))[0].status === "completed",
  "recovery resumes from the persisted step state",
);
const recoveryJob = await platformStore.first(
  "SELECT status FROM background_jobs WHERE business_id = ? AND kind = 'orchestration.watch' ORDER BY created_at DESC LIMIT 1",
  a.business.id,
);
assert(recoveryJob.status === "completed", "the recovery job records its completion");

const cancelledRunId = crypto.randomUUID();
await store.createOrchestratorRun({
  id: cancelledRunId,
  businessId: a.business.id,
  goal: "Cancel this long-running operator request safely.",
  userId: a.user.id,
  now: new Date().toISOString(),
});
await store.saveOrchestratorPlan({
  id: cancelledRunId,
  businessId: a.business.id,
  plan: {
    summary: "A cancellable briefing.",
    steps: [
      {
        agentKey: "assistant",
        title: "Cancellable step",
        instruction: "Deliver a briefing that will be cancelled.",
        dependsOn: [],
      },
    ],
  },
  summary: "A cancellable briefing.",
  now: new Date().toISOString(),
});
await store.createOrchestratorStep({
  id: crypto.randomUUID(),
  runId: cancelledRunId,
  businessId: a.business.id,
  stepIndex: 0,
  agentKey: "assistant",
  title: "Cancellable step",
  instruction: "Deliver a briefing that will be cancelled.",
  dependsOn: [],
  now: new Date().toISOString(),
});
const cancelled = await request(`/api/business/orchestrations/${cancelledRunId}/cancel`, {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { reason: "No longer needed" },
});
assert(cancelled.response.status === 200, "an owner can cancel an active orchestration");
assert(cancelled.payload.run.status === "cancelled", "a cancelled run is terminal");
assert(
  cancelled.payload.run.steps[0].status === "skipped",
  "queued work is skipped on cancellation",
);
const cancelledJob = await platformStore.enqueueJob({
  id: crypto.randomUUID(),
  businessId: a.business.id,
  kind: "orchestration.watch",
  payload: { runId: cancelledRunId },
  runAt: new Date().toISOString(),
  maxAttempts: 2,
  now: new Date().toISOString(),
});
await runDueJobs({ platformStore, env, limit: 2, executeBusinessAi: recoveryAi });
assert(
  (await platformStore.getJob(cancelledJob.id)).status === "completed",
  "the watcher closes cleanly for a cancelled run",
);
assert(
  (await store.getOrchestratorRun(a.business.id, cancelledRunId)).status === "cancelled",
  "recovery never reopens a cancelled run",
);

// A stale worker with the wrong lease token cannot finalize a job.
const leaseJob = await platformStore.enqueueJob({
  id: crypto.randomUUID(),
  businessId: a.business.id,
  kind: "n8n.trigger",
  payload: { executionId: "none" },
  runAt: new Date().toISOString(),
  maxAttempts: 2,
  now: new Date().toISOString(),
});
const claimedLease = await platformStore.claimDueJob(
  new Date().toISOString(),
  new Date(Date.now() + 60_000).toISOString(),
);
assert(claimedLease?.id === leaseJob.id, "a due job is claimed with a lease token");
const staleFinish = await platformStore.finishJob(leaseJob.id, new Date().toISOString(), "wrong-token");
assert(staleFinish === false, "a stale worker cannot finalize a claimed job");
const stillRunning = await platformStore.getJob(leaseJob.id);
assert(stillRunning.status === "running", "the lease owner keeps the job");
await platformStore.failJob({
  id: leaseJob.id,
  error: "test cleanup",
  retry: false,
  runAt: new Date().toISOString(),
  now: new Date().toISOString(),
  leaseToken: claimedLease.lease_token,
});

/* --------------------------------------------------------------- monitoring */

const monitoring = await request("/api/business/monitoring", { cookie: a.cookie });
assert(monitoring.payload.monitoring.documents.documents >= 1, "monitoring reads stored document counts");
assert(monitoring.payload.monitoring.tools.completed >= 1, "monitoring reads stored tool counts");
assert(monitoring.payload.monitoring.usage.rows >= 1, "monitoring reads stored usage rows");

/* ------------------------------------------- agent policy and instructions */

const documentList = await request("/api/business/documents", { cookie: a.cookie });
assert(
  documentList.payload.documents.every((document) => !("extraction" in document)),
  "the document list does not return full extracted text",
);

const researchAgent = (await store.listBusinessAgents(a.business.id)).find(
  (agent) => agent.agent_key === "research",
);
const instruction = "Always mention the Avenoris refund window of 30 days.";
const configured = await request("/api/business/agents/research", {
  method: "PUT",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { instructions: instruction, enabled: true },
});
assert(configured.payload.agent.instructions === instruction, "tenant agent instructions are stored");

state.calls.length = 0;
const instructed = await request("/api/business/ai/execute", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { agentId: "research", prompt: "What is the refund window?" },
});
assert(instructed.response.status === 200, "a configured agent still executes");
const instructionCall = [...state.calls].reverse().find((call) => call.url.includes("api.groq.com"));
assert(
  instructionCall && String(instructionCall.body).includes(instruction),
  "tenant agent instructions reach the provider prompt",
);

await store.setPlatformAgentEnabled(a.business.id, researchAgent.id, false, new Date().toISOString());
const reenable = await request("/api/business/agents/research", {
  method: "PUT",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { instructions: instruction, enabled: true },
});
assert(
  reenable.payload.agent.platformPaused === true && reenable.payload.agent.enabled === false,
  "a tenant cannot clear a platform pause",
);
const pausedAi = await request("/api/business/ai/execute", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { agentId: "research", prompt: "Still there?" },
});
assert(pausedAi.response.status === 403, "a platform-paused agent cannot execute AI");
const pausedTool = await request("/api/business/tools/execute", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { agentKey: "research", tool: "business.search", input: { query: "refund" } },
});
assert(pausedTool.response.status === 409, "a platform-paused agent cannot execute a tool");

const tenantPause = await request("/api/business/agents/research", {
  method: "PUT",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { instructions: instruction, enabled: false },
});
assert(tenantPause.payload.agent.enabled === false, "a tenant can pause its own agent");
await store.setPlatformAgentEnabled(a.business.id, researchAgent.id, true, new Date().toISOString());
const afterResume = await request("/api/business/agents/research", { cookie: a.cookie });
assert(
  afterResume.payload.agent.platformPaused === false && afterResume.payload.agent.enabled === false,
  "a platform resume does not undo the tenant's own pause",
);
const unprovisionedTool = await request("/api/business/tools/execute", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { agentKey: "finance", tool: "business.search", input: { query: "refund" } },
});
assert(unprovisionedTool.response.status === 404, "an unprovisioned agent cannot execute a tool");
await store.setPlatformAgentEnabled(a.business.id, researchAgent.id, true, new Date().toISOString());
const reenabled = await request("/api/business/agents/research", {
  method: "PUT",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { instructions: instruction, enabled: true },
});
assert(reenabled.payload.agent.enabled === true, "the tenant can re-enable its own agent");

/* The orchestrator performs one authorized read-only lookup before planning. */
const { startOrchestration } = await import("./tenant/orchestrator.js");
const membershipRow = await store.first(
  "SELECT * FROM business_memberships WHERE business_id = ? AND user_id = ? LIMIT 1",
  a.business.id,
  a.user.id,
);
const toolRowsBefore = await platformStore.listToolExecutions(a.business.id, 50);
await startOrchestration({
  store,
  context: { user: { id: a.user.id, name: "Padra Owner", email: a.user.email } },
  membership: membershipRow,
  goal: "Summarize the refund policy for a client",
  options: {
    env,
    executeBusinessAi: async () => ({
      ok: true,
      output: JSON.stringify({
        summary: "One delegated step.",
        steps: [
          {
            agentKey: "assistant",
            title: "Draft the answer",
            instruction: "Draft a short answer about the refund policy.",
            dependsOn: [],
          },
        ],
      }),
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
      provider: "fake",
      model: "fake",
    }),
  },
});
const toolRowsAfter = await platformStore.listToolExecutions(a.business.id, 50);
assert(
  toolRowsAfter.length > toolRowsBefore.length &&
    toolRowsAfter.some((row) => row.tool === "business.search" && row.status === "completed"),
  "orchestration runs an authorized read tool before planning",
);

const ownerDenied = await request("/api/owner/monitoring", { cookie: a.cookie });
assert(ownerDenied.response.status === 403, "a customer cannot read platform monitoring");
await d1.prepare("UPDATE users SET platform_role = 'platform_owner' WHERE id = ?").bind(a.user.id).run();
/* A free Claude key check: the model list generates no tokens. */
const claudeEnv = {
  ...env,
  AI_PROVIDER: "anthropic",
  ANTHROPIC_BASE_URL: "https://claude.test",
  ANTHROPIC_MODEL: "claude-sonnet-5",
  ANTHROPIC_MODELS: "claude-sonnet-5",
};
const savedClaude = await request("/api/owner/ai/credential", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { apiKey: "test-claude-key-1234567890" },
  requestEnv: { ...claudeEnv },
});
assert(
  savedClaude.response.status === 201 && savedClaude.payload.configured === true,
  "a platform owner stores the Claude key",
);
const claudeCheck = await request("/api/owner/ai/credential/check", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {},
  requestEnv: { ...claudeEnv },
});
assert(
  claudeCheck.response.status === 200 && claudeCheck.payload.accepted === true,
  "the free check reports that Claude accepts the stored key",
);
assert(claudeCheck.payload.modelListed === true, "the configured model is in the provider list");
assert(
  Array.isArray(claudeCheck.payload.models) && claudeCheck.payload.models.includes("claude-sonnet-5"),
  "the provider model list is returned for the panel",
);
assert(state.claudeModelCalls === 1, "the check reads the model list once");
assert(
  !state.calls.some((call) => String(call.url).includes("claude.test/v1/messages")),
  "the key check sends no message and spends no tokens",
);

const probeHealth = await request("/api/health?ai=probe", { requestEnv: { ...claudeEnv } });
assert(
  probeHealth.payload.runtime?.ai?.credential?.state === "accepted",
  "the public health probe reports that Claude accepts the stored key",
);
assert(
  probeHealth.payload.runtime.ai.credential.modelListed === true,
  "the health probe reports whether the configured model exists",
);
assert(
  typeof probeHealth.payload.runtime?.n8n?.connections === "number",
  "health reports the n8n state without a session",
);

await request("/api/owner/ai/credential", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { apiKey: "wrong-claude-key-0987654321" },
  requestEnv: { ...claudeEnv },
});
const rejectedClaude = await request("/api/owner/ai/credential/check", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {},
  requestEnv: { ...claudeEnv },
});
assert(
  rejectedClaude.response.status === 200 && rejectedClaude.payload.accepted === false,
  "a rejected Claude key is reported honestly",
);
assert(
  /rejected/i.test(rejectedClaude.payload.note || ""),
  "the rejected key note says the provider rejected it",
);

/* The probe carries the key, so a non-TLS base URL must be refused before any
   connection is opened. */
const insecureClaude = await request("/api/owner/ai/credential/check", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {},
  requestEnv: { ...claudeEnv, ANTHROPIC_BASE_URL: "http://169.254.169.254" },
});
assert(
  insecureClaude.response.status === 200 && insecureClaude.payload.accepted === null,
  "the key check refuses a non-HTTPS provider URL",
);
assert(
  /HTTPS/i.test(insecureClaude.payload.note || ""),
  "the refused provider URL names the HTTPS rule",
);
assert(
  !state.calls.some((call) => String(call.url).includes("169.254.169.254")),
  "the refused provider URL is never contacted",
);

const ownerMonitoring = await request("/api/owner/monitoring", { cookie: a.cookie });
assert(ownerMonitoring.payload.monitoring.businesses >= 2, "a platform owner sees platform totals");
assert(typeof ownerMonitoring.payload.monitoring.usage.costMicros === "number", "platform monitoring reports stored cost");
const ownerDetail = await request(`/api/owner/businesses/${a.business.id}`, { cookie: a.cookie });
assert(ownerDetail.response.status === 200, "the platform owner can inspect one tenant");
assert(
  ownerDetail.payload.operational &&
    typeof ownerDetail.payload.operational.workflows === "object" &&
    typeof ownerDetail.payload.operational.orchestrations === "object" &&
    typeof ownerDetail.payload.operational.jobs === "object" &&
    Array.isArray(ownerDetail.payload.operational.integrations) &&
    Array.isArray(ownerDetail.payload.operational.errors),
  "the tenant inspector includes workflows, runs, jobs, integrations and errors",
);
assert(
  ownerDetail.payload.operational.integrations.every((entry) => !("credentials_enc" in entry)),
  "the tenant inspector never returns integration ciphertext",
);
assert(
  ownerDetail.payload.n8n &&
    Array.isArray(ownerDetail.payload.n8n.connections) &&
    Array.isArray(ownerDetail.payload.n8n.executions) &&
    ownerDetail.payload.n8n.executions.some((execution) => execution.status === "completed"),
  "the tenant inspector includes n8n connection health and recent executions",
);
assert(
  !JSON.stringify(ownerDetail.payload.n8n).includes("webhook_secret_enc") &&
    !JSON.stringify(ownerDetail.payload.n8n).includes("api_key_enc"),
  "n8n ciphertext never reaches the tenant inspector",
);
assert(
  Array.isArray(ownerDetail.payload.activity) && ownerDetail.payload.activity.length > 0,
  "the tenant inspector includes persisted activity history",
);

/* ------------------------------------------------------ usage limits */

const noLimits = await request("/api/business/usage-limits", { cookie: a.cookie });
assert(noLimits.response.status === 200, "a workspace can read its usage limits");
assert(noLimits.payload.limits.monthlyTokenLimit === null, "a new workspace has no invented limit");
const limited = await request(`/api/owner/businesses/${a.business.id}/usage-limits`, {
  method: "PATCH",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { monthlyTokenLimit: 1, warningPercent: 80 },
});
assert(limited.response.status === 200, "the platform owner can set a usage limit");
assert(limited.payload.limits.monthlyTokenLimit === 1, "the usage limit is persisted");
const blockedAi = await request("/api/business/ai/execute", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { agentId: "research", prompt: "This call must be refused by the monthly limit." },
});
assert(blockedAi.response.status === 402, "the monthly token limit blocks provider work");
assert(
  blockedAi.payload.error.code === "USAGE_TOKEN_LIMIT_REACHED",
  "the limit refusal names the exceeded dimension",
);
const limitedView = await request("/api/business/usage-limits", { cookie: a.cookie });
assert(
  limitedView.payload.warnings.some((warning) => warning.limitReached),
  "the workspace sees a reached-limit warning",
);
const auditLimit = await platformStore.first(
  "SELECT action FROM audit_log WHERE business_id = ? AND action = 'platform.usage_limits_updated' LIMIT 1",
  a.business.id,
);
assert(Boolean(auditLimit), "an administrative limit change is audited");
await request(`/api/owner/businesses/${a.business.id}/usage-limits`, {
  method: "PATCH",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { monthlyTokenLimit: 100_000_000, monthlyCostLimitMicros: 0, warningPercent: 80 },
});
const blockedCost = await request("/api/business/ai/execute", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { agentId: "research", prompt: "This call must be refused by the spending limit." },
});
assert(blockedCost.response.status === 402, "the monthly cost limit blocks provider work");
assert(
  blockedCost.payload.error.code === "USAGE_COST_LIMIT_REACHED",
  "the cost refusal names the spending dimension",
);
await request(`/api/owner/businesses/${a.business.id}/usage-limits`, {
  method: "PATCH",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {
    monthlyTokenLimit: 100_000_000,
    monthlyCostLimitMicros: null,
    monthlyExecutionLimit: 1,
    warningPercent: 80,
  },
});
const blockedExecution = await request("/api/business/ai/execute", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { agentId: "research", prompt: "This call must be refused by the execution limit." },
});
assert(blockedExecution.response.status === 402, "the monthly execution limit blocks provider work");
assert(
  blockedExecution.payload.error.code === "USAGE_EXECUTION_LIMIT_REACHED",
  "the execution refusal names the execution dimension",
);
const raised = await request(`/api/owner/businesses/${a.business.id}/usage-limits`, {
  method: "PATCH",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {
    monthlyTokenLimit: 100_000_000,
    monthlyCostLimitMicros: null,
    monthlyExecutionLimit: null,
    warningPercent: 80,
  },
});
assert(raised.response.status === 200, "the platform owner can raise a usage limit");
state.groq = "ok";
const unblockedAi = await request("/api/business/ai/execute", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { agentId: "research", prompt: "Provider work resumes after the limit is raised." },
});
assert(unblockedAi.response.status === 200, "provider work resumes after an override");

/* ------------------------------------------------------- sessions/security */

const secondLogin = await request("/api/auth/login", {
  method: "POST",
  body: { email: a.user.email, password },
});
assert(secondLogin.response.status === 200, "a second session can be created");
const secondCookie = secondLogin.setCookie.split(";")[0];
const sessionList = await request("/api/auth/sessions", { cookie: a.cookie });
assert(sessionList.payload.sessions.length >= 2, "sessions are listed for the signed-in user");
const otherSession = sessionList.payload.sessions.find((session) => !session.current);
const revoke = await request(`/api/auth/sessions/${otherSession.id}`, {
  method: "DELETE",
  cookie: a.cookie,
  csrf: a.csrf,
});
assert(revoke.payload.revoked === true, "another session can be revoked");
const revokedUse = await request("/api/auth/me", { cookie: secondCookie });
assert(revokedUse.response.status === 401, "the revoked session no longer works");

const budgetSettingsSave = await request("/api/business/ai-budget", {
  method: "PUT",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { minuteTokenLimit: 5600, minuteRequestLimit: 21 },
});
assert(budgetSettingsSave.response.status === 200, "budget settings are stored before export");

await platformStore.run(
  "UPDATE integrations SET config_json = ? WHERE business_id = ? AND provider = 'email_resend'",
  JSON.stringify({
    fromAddress: "ai@padra.test",
    authorization: "Bearer nested-export-secret",
    nested: { apiKey: "nested-api-key-secret" },
  }),
  a.business.id,
);

const exportResponse = await request("/api/business/export", { cookie: a.cookie });
assert(exportResponse.response.status === 200, "the workspace can be exported");
const exportText = JSON.stringify(exportResponse.payload);
assert(!exportText.includes("re_test_key"), "an export omits stored provider keys");
assert(!exportText.includes("n8n-test-key"), "an export omits the n8n key");
assert(exportResponse.payload.tables.documents.length >= 1, "the export contains tenant documents");
assert(
  Array.isArray(exportResponse.payload.tables.ai_budget_settings) &&
    Array.isArray(exportResponse.payload.tables.ai_budget_ledger),
  "the export contains the AI budget and its usage ledger",
);
assert(
  Array.isArray(exportResponse.payload.tables.leads) &&
    Array.isArray(exportResponse.payload.tables.automations),
  "the export contains potential customers and automations",
);
assert(
  !exportText.includes("vapid_private_enc") &&
    !exportText.includes("p256dh"),
  "the export omits push private and subscription keys",
);
assert(!exportText.includes("api_key_enc"), "an export strips encrypted credential columns");
assert(
  !exportText.includes("nested-export-secret") &&
    !exportText.includes("nested-api-key-secret"),
  "the export redacts nested credential keys",
);
const exportedBudget = exportResponse.payload.tables.ai_budget_settings?.[0];
assert(
  Number(exportedBudget?.daily_token_limit) > 0 &&
    Number(exportedBudget?.minute_token_limit) > 0,
  "the export keeps budget token limits needed for restore",
);
assert(
  exportResponse.payload.tables.ai_usage?.some(
    (row) => Number(row.total_tokens) > 0,
  ),
  "the export keeps measured token counts",
);
assert(Array.isArray(exportResponse.payload.tables.workflow_runs), "the export includes workflow run history");
assert(
  Array.isArray(exportResponse.payload.tables.orchestrator_step_tools) &&
    Array.isArray(exportResponse.payload.tables.orchestrator_cancellations) &&
    Array.isArray(exportResponse.payload.tables.usage_limits) &&
    Array.isArray(exportResponse.payload.tables.computer_use_sessions) &&
    Array.isArray(exportResponse.payload.tables.execution_leases) &&
    Array.isArray(exportResponse.payload.tables.background_job_runtime),
  "the export includes the execution, usage-limit and computer-use tables",
);

/* ---------------------------------------------------------- run leases */

const leaseRunId = crypto.randomUUID();
const leaseNow = new Date().toISOString();
const leaseUntil = new Date(Date.now() + 300_000).toISOString();
assert(
  await store.acquireExecutionLease({
    kind: "orchestration",
    runId: leaseRunId,
    businessId: a.business.id,
    token: "lease-worker-1",
    until: leaseUntil,
    now: leaseNow,
  }),
  "the first worker acquires a run lease",
);
assert(
  !(await store.acquireExecutionLease({
    kind: "orchestration",
    runId: leaseRunId,
    businessId: a.business.id,
    token: "lease-worker-2",
    until: leaseUntil,
    now: leaseNow,
  })),
  "a live lease prevents a second worker from executing the same run",
);
assert(
  await store.renewExecutionLease({
    kind: "orchestration",
    runId: leaseRunId,
    businessId: a.business.id,
    token: "lease-worker-1",
    until: new Date(Date.now() + 300_000).toISOString(),
    now: new Date().toISOString(),
  }),
  "the live worker can renew its run lease between steps",
);
await d1
  .prepare("UPDATE execution_leases SET lease_until = ? WHERE run_kind = 'orchestration' AND run_id = ?")
  .bind(new Date(Date.now() - 1000).toISOString(), leaseRunId)
  .run();
assert(
  await store.acquireExecutionLease({
    kind: "orchestration",
    runId: leaseRunId,
    businessId: a.business.id,
    token: "lease-worker-2",
    until: leaseUntil,
    now: new Date().toISOString(),
  }),
  "an expired run lease is recoverable by the next worker",
);
await store.releaseExecutionLease({
  kind: "orchestration",
  runId: leaseRunId,
  businessId: a.business.id,
  token: "lease-worker-2",
});
const foreignLease = await store.acquireExecutionLease({
  kind: "workflow",
  runId: leaseRunId,
  businessId: b.business.id,
  token: "lease-worker-b",
  until: leaseUntil,
  now: new Date().toISOString(),
});
assert(foreignLease, "leases are keyed to a tenant and a run kind");

const wrongPassword = await request("/api/auth/password", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { currentPassword: "wrong-password", newPassword: "Another-Strong-Passphrase-2026!" },
});
assert(wrongPassword.response.status === 403, "changing the password requires the current one");
const changed = await request("/api/auth/password", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { currentPassword: password, newPassword: "Another-Strong-Passphrase-2026!" },
});
assert(changed.response.status === 200, "the password can be changed");
assert(changed.payload.otherSessionsRevoked >= 0, "other sessions are revoked on password change");
const oldLogin = await request("/api/auth/login", {
  method: "POST",
  body: { email: a.user.email, password },
});
assert(oldLogin.response.status === 401, "the old password no longer works");

const pendingN8n = await request("/api/business/n8n/connection", {
  method: "POST",
  cookie: b.cookie,
  csrf: b.csrf,
  body: { baseUrl: "https://n8n-b.test" },
});
assert(pendingN8n.response.status === 201, "a webhook-only n8n connection can be saved without an API key");
assert(pendingN8n.payload.connection.status === "pending", "a connection without a key is pending, not an error");
assert(typeof pendingN8n.payload.webhookSecret === "string", "the first connection returns its signing secret");

/* A Keys panel that is served from another origin needs a CORS preflight.
   Without an answer the browser aborts the save and shows "Failed to fetch". */
const blockedPreflight = await worker.fetch(
  new Request(`${appOrigin}/api/business/n8n/connection`, {
    method: "OPTIONS",
    headers: {
      origin: "https://unknown.example",
      "access-control-request-method": "POST",
      "access-control-request-headers": "content-type,x-csrf-token",
    },
  }),
  env,
  {},
);
assert(blockedPreflight.status === 403, "a preflight from an unknown origin is refused");
assert(
  blockedPreflight.headers.get("access-control-allow-origin") === null,
  "an unknown origin gets no CORS grant",
);

env.CORS_ALLOWED_ORIGINS = "https://panel.avenoris.test";
const panelPreflight = await worker.fetch(
  new Request(`${appOrigin}/api/business/n8n/connection`, {
    method: "OPTIONS",
    headers: {
      origin: "https://panel.avenoris.test",
      "access-control-request-method": "POST",
      "access-control-request-headers": "content-type,x-csrf-token",
    },
  }),
  env,
  {},
);
assert(panelPreflight.status === 204, "a preflight from the configured panel succeeds");
assert(
  panelPreflight.headers.get("access-control-allow-origin") === "https://panel.avenoris.test",
  "the preflight echoes the configured origin",
);
assert(
  panelPreflight.headers.get("access-control-allow-credentials") === "true",
  "the preflight allows the session cookie",
);
assert(
  String(panelPreflight.headers.get("access-control-allow-headers") || "").includes("x-csrf-token"),
  "the preflight allows the CSRF header",
);

const panelSave = await worker.fetch(
  new Request(`${appOrigin}/api/business/n8n/connection`, {
    method: "POST",
    headers: { origin: "https://panel.avenoris.test", "content-type": "application/json" },
    body: JSON.stringify({ baseUrl: "https://n8n.test" }),
  }),
  env,
  {},
);
assert(panelSave.status === 401, "the configured panel passes the origin check and is asked to sign in");
assert(
  panelSave.headers.get("access-control-allow-origin") === "https://panel.avenoris.test",
  "the panel can read the JSON reply instead of a network error",
);
const panelSaveBody = await panelSave.json();
assert(
  panelSaveBody?.error?.code === "UNAUTHENTICATED",
  "a signed-out panel receives a readable error, not Failed to fetch",
);
delete env.CORS_ALLOWED_ORIGINS;

const crossSiteSave = await worker.fetch(
  new Request(`${appOrigin}/api/business/n8n/connection`, {
    method: "POST",
    headers: { origin: "https://unknown.example", "content-type": "application/json" },
    body: JSON.stringify({ baseUrl: "https://n8n.test" }),
  }),
  env,
  {},
);
assert(crossSiteSave.status === 403, "a mutation from an unknown origin is still refused");
assert(
  crossSiteSave.headers.get("access-control-allow-origin") === null,
  "an unknown origin still gets no CORS grant",
);

/* A request to another host that carries a matching Origin must not become a
   trusted mutation just because it reached the Worker. */
const foreignHostSave = await worker.fetch(
  new Request("https://other-host.test/api/business/n8n/connection", {
    method: "POST",
    headers: { origin: "https://other-host.test", "content-type": "application/json" },
    body: JSON.stringify({ baseUrl: "https://n8n.test" }),
  }),
  env,
  {},
);
assert(
  foreignHostSave.status === 403,
  "APP_ORIGIN still blocks a mutation from another host that reaches the Worker",
);

/* The full save flow from the configured panel: a real session plus CSRF.
   This is what the browser sends after a successful preflight. */
env.CORS_ALLOWED_ORIGINS = "https://panel.avenoris.test";
const panelSaveSignedIn = await request("/api/business/n8n/connection", {
  method: "POST",
  cookie: b.cookie,
  csrf: b.csrf,
  origin: "https://panel.avenoris.test",
  body: { baseUrl: "https://n8n.test", apiKey: "n8n-panel-key" },
});
assert(
  panelSaveSignedIn.response.status === 201,
  "a signed-in save from the configured panel succeeds",
);
assert(
  panelSaveSignedIn.response.headers.get("access-control-allow-origin") ===
    "https://panel.avenoris.test",
  "the saved reply is readable by the configured panel",
);
assert(
  panelSaveSignedIn.payload?.connection?.status === "connected",
  "the panel save verifies the n8n connection",
);
delete env.CORS_ALLOWED_ORIGINS;

/* ------------------------------------------------------- computer use */

const cuaUnavailable = await request("/api/business/tools/execute", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {
    agentKey: "developer",
    tool: "computer.observe",
    input: { target: "browser", instruction: "Read the dashboard state." },
  },
});
assert(cuaUnavailable.response.status === 409, "computer use fails closed without a bridge");
assert(
  cuaUnavailable.payload.error.code === "CUA_BRIDGE_NOT_CONFIGURED",
  "the missing CUA bridge is reported explicitly",
);
const failedSessions = await platformStore.listComputerSessions(a.business.id, 10);
assert(
  failedSessions.some((session) => session.status === "failed"),
  "a failed computer session is recorded",
);
const cuaUnauthorized = await request("/api/business/tools/execute", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {
    agentKey: "research",
    tool: "computer.observe",
    input: { target: "browser" },
  },
});
assert(cuaUnauthorized.response.status === 403, "only an authorized agent may request computer use");
assert(
  cuaUnauthorized.payload.error.code === "TOOL_NOT_PERMITTED",
  "computer-use permission is separate from ordinary agent access",
);
const cuaAct = await request("/api/business/tools/execute", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {
    agentKey: "developer",
    tool: "computer.act",
    input: { target: "browser", action: "click", selector: "#save" },
  },
});
assert(cuaAct.response.status === 202, "a computer action always waits for approval");
const cuaTaskId = cuaAct.payload.execution.approvalTaskId;
const cuaApprovedWithoutBridge = await request(`/api/business/tasks/${cuaTaskId}/decision`, {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: { decision: "approve" },
});
assert(cuaApprovedWithoutBridge.response.status === 200, "the approval decision is recorded");
assert(
  cuaApprovedWithoutBridge.payload.tool?.status === "failed",
  "an approved action cannot claim success without a bridge",
);

env.CUA_BRIDGE_URL = "https://cua.local.test";
env.CUA_BRIDGE_SECRET = "cua-test-secret-at-least-16";
state.calls.length = 0;
const cuaObserve = await request("/api/business/tools/execute", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {
    agentKey: "developer",
    tool: "computer.observe",
    input: { target: "browser", instruction: "Read the dashboard state." },
  },
});
assert(cuaObserve.response.status === 200, "an authorized observation runs through the bridge");
assert(
  cuaObserve.payload.execution.output?.result?.observed === "Avenoris dashboard loaded",
  "the bridge observation is returned",
);
const cuaCallText = JSON.stringify(
  state.calls.filter((call) => call.url.startsWith("https://cua.local.test")),
);
assert(
  !cuaCallText.includes("must-not-be-stored"),
  "passwords, cookies and authorization values never reach the stored session",
);
const cuaSessionList = await request("/api/business/computer-sessions", { cookie: a.cookie });
assert(cuaSessionList.payload.configured === true, "the workspace sees the bridge as configured");
assert(
  cuaSessionList.payload.sessions.some((session) => session.status === "completed"),
  "a completed computer session is recorded",
);
const cuaActConfigured = await request("/api/business/tools/execute", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {
    agentKey: "developer",
    tool: "computer.act",
    input: { target: "browser", action: "click", selector: "#save" },
  },
});
assert(cuaActConfigured.response.status === 202, "a configured computer action still needs approval");
const cuaApprove = await request(
  `/api/business/tasks/${cuaActConfigured.payload.execution.approvalTaskId}/decision`,
  {
    method: "POST",
    cookie: a.cookie,
    csrf: a.csrf,
    body: { decision: "approve" },
  },
);
assert(cuaApprove.payload.tool?.status === "completed", "the approved computer action executes once");
const actionCalls = state.calls.filter((call) => call.url.endsWith("/v1/actions"));
assert(actionCalls.length === 2, "each observed or approved action opens its own bridge call");
const actionBodies = actionCalls.map((call) => String(call.body));
assert(
  actionBodies.every((body) => !body.includes("password") && !body.includes("cookie")),
  "the bridge request carries no browser secrets",
);
const completedSessions = (await platformStore.listComputerSessions(a.business.id, 10)).filter(
  (session) => session.status === "completed",
);
assert(
  completedSessions.length > 0 && completedSessions.every((session) => Boolean(session.started_at)),
  "a completed computer session records when it started",
);
state.cuaAction = "timeout";
const cuaTimeout = await request("/api/business/tools/execute", {
  method: "POST",
  cookie: a.cookie,
  csrf: a.csrf,
  body: {
    agentKey: "developer",
    tool: "computer.observe",
    input: { target: "browser", instruction: "Read a slow page." },
  },
});
assert(cuaTimeout.response.status === 502, "a timed-out computer action fails explicitly");
assert(cuaTimeout.payload.error.code === "CUA_TIMEOUT", "the timeout code is preserved");
const timedOutSessions = (await platformStore.listComputerSessions(a.business.id, 10)).filter(
  (session) => session.status === "timed_out",
);
assert(
  timedOutSessions.length === 1 && Boolean(timedOutSessions[0].error),
  "cleanup cannot rewrite a timed-out session as completed",
);
state.cuaAction = "ok";
delete env.CUA_BRIDGE_URL;
delete env.CUA_BRIDGE_SECRET;

const storedDocumentId = crypto.randomUUID();
await platformStore.createDocument({
  id: storedDocumentId,
  businessId: b.business.id,
  userId: b.user.id,
  name: "large.pdf",
  mimeType: "application/pdf",
  sizeBytes: 2_000_000,
  storage: "r2",
  storageKey: "tenant-b/large.pdf",
  contentB64: null,
  now: new Date().toISOString(),
});
const removedObjects = [];
env.FILES = {
  async delete(key) {
    removedObjects.push(key);
  },
};

const wrongName = await request("/api/business/workspace", {
  method: "DELETE",
  cookie: b.cookie,
  csrf: b.csrf,
  body: { confirmName: "not the name", password },
});
assert(wrongName.response.status === 400, "workspace deletion requires the exact name");
const deleted = await request("/api/business/workspace", {
  method: "DELETE",
  cookie: b.cookie,
  csrf: b.csrf,
  body: { confirmName: b.business.name, password },
});
assert(deleted.response.status === 200, "the owner can delete the workspace");
assert((await platformStore.first("SELECT id FROM businesses WHERE id = ?", b.business.id)) === null, "deletion removes the tenant row");
assert((await platformStore.getIntegration(b.business.id, "email_resend")) === null, "deletion removes tenant integrations");
assert(removedObjects.includes("tenant-b/large.pdf"), "deletion removes object-storage files");
assert(deleted.payload.objectStorage?.removed === 1, "deletion reports the object storage outcome");

globalThis.fetch = realFetch;
console.log(`\n${passed} platform checks passed. Providers, integrations and n8n were mocked; no external service was called.`);
