/*
 * Automation Center and Web Push checks.
 *
 * The Worker, D1 migrations, automation scheduler, Google read adapter and the
 * push sender run in-process. Only two outbound hosts are allowed: the Google
 * API mock and the push service mock. Every push body is decrypted with the
 * test device's private key, so the RFC 8291 wire format is verified instead of
 * assumed. No model provider is called.
 */
import { readFileSync } from "node:fs";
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
import { sealJson } from "./tenant/crypto.js";
import { resolveProviderChain } from "./tenant/providers.js";

const migrationFiles = [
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
  "0025_tenant_oauth_apps.sql",
  "0026_oauth_state_binding.sql",
  "0027_sheet_write_requests.sql",
  "0028_integration_revocation_status.sql",
];
const d1 = new LocalD1();
for (const file of migrationFiles) {
  d1.exec(readFileSync(new URL(`./db/migrations/${file}`, import.meta.url), "utf8"));
}
d1.exec("PRAGMA foreign_keys = ON");
const store = new TenantStore(d1);
const platformStore = new PlatformStore(d1);

const appOrigin = "https://automation.test";
const password = "Automation-Center-Passphrase-2026!";
const env = {
  DB: d1,
  APP_ORIGIN: appOrigin,
  EXECUTION_MODE: "inline",
  INTEGRATION_ENCRYPTION_KEY: "7d".repeat(32),
  AI_PROVIDER: "anthropic",
  AI_DISABLED_AGENTS: "",
  ANTHROPIC_BASE_URL: "https://api.unused.test",
  ANTHROPIC_API_KEY: "not-used",
  ANTHROPIC_MODEL: "claude-sonnet-5",
  ANTHROPIC_MODELS: "claude-sonnet-5",
};

const encoder = new TextEncoder();
const decoder = new TextDecoder();
let passed = 0;
function assert(condition, label) {
  if (!condition) throw new Error(`FAIL: ${label}`);
  passed += 1;
  console.log(`ok ${passed} - ${label}`);
}

function base64url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function fromBase64url(value) {
  const clean = String(value).replace(/-/g, "+").replace(/_/g, "/");
  const padded = clean + "=".repeat((4 - (clean.length % 4)) % 4);
  return Uint8Array.from(atob(padded), (character) => character.charCodeAt(0));
}
function concat(...parts) {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const push = {
  mode: "ok",
  requests: [],
};
let lastWebhookBody = "";
const sheetAppends = [];
const sheetTestId = "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789";

globalThis.fetch = async (input, init = {}) => {
  const url = String(input);
  if (url.startsWith("https://gmail.googleapis.com/gmail/v1/users/me/profile")) {
    return new Response(JSON.stringify({ emailAddress: "owner@automation.test" }), { status: 200 });
  }
  if (url.startsWith("https://gmail.googleapis.com/gmail/v1/users/me/messages?")) {
    return new Response(
      JSON.stringify({ messages: [{ id: "m1" }, { id: "m2" }], resultSizeEstimate: 2 }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }
  if (url.startsWith("https://gmail.googleapis.com/gmail/v1/users/me/messages/m1")) {
    return new Response(
      JSON.stringify({
        id: "m1",
        snippet: "The signed contract is ready.",
        payload: {
          headers: [
            { name: "Subject", value: "Contract ready" },
            { name: "From", value: "partner@example.com" },
            { name: "Date", value: "Wed, 10 Dec 2026 07:00:00 +0000" },
          ],
        },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }
  if (url.startsWith("https://gmail.googleapis.com/gmail/v1/users/me/messages/m2")) {
    return new Response(
      JSON.stringify({
        id: "m2",
        snippet: "Invoice approved.",
        payload: {
          headers: [
            { name: "Subject", value: "Invoice approved" },
            { name: "From", value: "finance@example.com" },
            { name: "Date", value: "Wed, 10 Dec 2026 06:30:00 +0000" },
          ],
        },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }
  if (url.startsWith("https://www.googleapis.com/calendar/v3/users/me/calendarList")) {
    return new Response(JSON.stringify({ items: [{ id: "primary", summary: "Owner" }] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }
  if (url.startsWith("https://www.googleapis.com/calendar/v3/calendars/primary/events")) {
    return new Response(
      JSON.stringify({
        items: [
          {
            id: "e1",
            summary: "Quarterly review",
            start: { dateTime: "2026-12-10T09:00:00Z" },
            end: { dateTime: "2026-12-10T10:00:00Z" },
            location: "Room 2",
            status: "confirmed",
          },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }
  if (url.startsWith("https://sheets.googleapis.com/v4/spreadsheets/")) {
    if (url.includes(":append")) {
      sheetAppends.push(JSON.parse(String(init.body || "{}")));
      return new Response(
        JSON.stringify({
          updates: { updatedRange: "Sheet1!A3:B3", updatedRows: 1, updatedCells: 2 },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return new Response(
      JSON.stringify({
        range: "Sheet1!A1:B2",
        values: [
          ["Name", "Status"],
          ["Test customer", "New"],
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }
  if (url.startsWith("https://n8n.check.test/webhook/")) {
    lastWebhookBody = String(init.body || "");
    return new Response(JSON.stringify({ ok: true, executionId: "remote-check-1" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }
  if (url.startsWith("https://push.example.test/")) {
    push.requests.push({ url, headers: init.headers || {}, body: new Uint8Array(init.body) });
    if (push.mode === "expired") return new Response("gone", { status: 410 });
    return new Response("", { status: 201 });
  }
  throw new Error(`Unexpected network call in automation check: ${url}`);
};

let sequence = 0;
async function request(path, { method = "GET", body, cookie, csrf, origin = appOrigin, headers = {} } = {}) {
  const requestHeaders = {
    origin,
    "cf-connecting-ip": `automation-test-${++sequence}`,
    ...headers,
  };
  if (body !== undefined) requestHeaders["content-type"] = "application/json";
  if (cookie) requestHeaders.cookie = cookie;
  if (csrf) requestHeaders["x-csrf-token"] = csrf;
  const response = await worker.fetch(
    new Request(`${appOrigin}${path}`, {
      method,
      headers: requestHeaders,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    env,
  );
  const type = response.headers.get("content-type") || "";
  const payload = type.includes("application/json") ? await response.json() : await response.text();
  return { response, payload };
}

async function seedTenant({ email, name, businessName, industry }) {
  const userId = crypto.randomUUID();
  const businessId = crypto.randomUUID();
  const token = randomToken(32);
  const csrf = randomToken(32);
  const slug = `${businessName.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 30)}-${businessId.slice(0, 8)}`;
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
    now: new Date().toISOString(),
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

async function seedMember({ businessId, email, name }) {
  const userId = crypto.randomUUID();
  const token = randomToken(32);
  const csrf = randomToken(32);
  const now = new Date().toISOString();
  await store.createUserSession({
    userId,
    email,
    displayName: name,
    passwordHash: await hashPassword(password),
    now,
    tokenHash: await sha256(randomToken(32)),
    csrfToken: randomToken(32),
    expiresAt: new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString(),
  });
  await store.addMember({
    membershipId: crypto.randomUUID(),
    businessId,
    userId,
    role: "member",
    permissions: permissionsForRole("member"),
    now,
  });
  await store.createSession({
    tokenHash: await sha256(token),
    userId,
    activeBusinessId: businessId,
    csrfToken: csrf,
    createdAt: now,
    expiresAt: new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString(),
  });
  return { user: { id: userId, email }, cookie: `__Host-avenoris_session=${token}`, csrf };
}

async function seedGoogle(businessId, now = new Date().toISOString()) {
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  for (const provider of ["google_gmail_read", "google_calendar_read"]) {
    await d1
      .prepare(
        `INSERT INTO integrations
           (id, business_id, provider, status, config_json, credentials_enc, scopes_json,
            created_at, updated_at)
         VALUES (?, ?, ?, 'connected', '{}', ?, ?, ?, ?)`,
      )
      .bind(
        crypto.randomUUID(),
        businessId,
        provider,
        await sealJson(env, {
          accessToken: `access-${provider}`,
          refreshToken: null,
          expiresAt,
        }),
        JSON.stringify([
          provider === "google_gmail_read"
            ? "https://www.googleapis.com/auth/gmail.readonly"
            : "https://www.googleapis.com/auth/calendar.readonly",
        ]),
        now,
        now,
      )
      .run();
  }
}

async function seedSheets(businessId, sheetId, now = new Date().toISOString()) {
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  for (const [provider, scope] of [
    ["google_sheets_read", "https://www.googleapis.com/auth/spreadsheets.readonly"],
    ["google_sheets_write", "https://www.googleapis.com/auth/spreadsheets"],
  ]) {
    await d1
      .prepare(
        `INSERT INTO integrations
           (id, business_id, provider, status, config_json, credentials_enc, scopes_json,
            created_at, updated_at)
         VALUES (?, ?, ?, 'connected', ?, ?, ?, ?, ?)`,
      )
      .bind(
        crypto.randomUUID(),
        businessId,
        provider,
        JSON.stringify({ testSpreadsheetId: sheetId, testRange: "A1:B2" }),
        await sealJson(env, {
          accessToken: `access-${provider}`,
          refreshToken: null,
          expiresAt,
        }),
        JSON.stringify([scope]),
        now,
        now,
      )
      .run();
  }
}

async function decryptPush(body, privateKey, clientPublic, authSecret) {
  const header = body.slice(0, 86);
  const salt = header.slice(0, 16);
  const idLength = header[20];
  const ephemeralPublic = header.slice(21, 21 + idLength);
  if (idLength !== 65) throw new Error("unexpected ephemeral key length");
  const ciphertext = body.slice(86);
  const ephemeralKey = await crypto.subtle.importKey(
    "raw",
    ephemeralPublic,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const shared = new Uint8Array(
    await crypto.subtle.deriveBits({ name: "ECDH", public: ephemeralKey }, privateKey, 256),
  );
  const hkdf = async (saltBytes, ikm, info, length) => {
    const key = await crypto.subtle.importKey("raw", ikm, { name: "HKDF" }, false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits(
      { name: "HKDF", hash: "SHA-256", salt: saltBytes, info },
      key,
      length * 8,
    );
    return new Uint8Array(bits);
  };
  const ikm = await hkdf(
    authSecret,
    shared,
    concat(encoder.encode("WebPush: info"), new Uint8Array([0]), clientPublic, ephemeralPublic),
    32,
  );
  const cek = await hkdf(
    salt,
    ikm,
    concat(encoder.encode("Content-Encoding: aes128gcm"), new Uint8Array([0])),
    16,
  );
  const nonce = await hkdf(
    salt,
    ikm,
    concat(encoder.encode("Content-Encoding: nonce"), new Uint8Array([0])),
    12,
  );
  const key = await crypto.subtle.importKey("raw", cek, { name: "AES-GCM" }, false, ["decrypt"]);
  const plaintext = new Uint8Array(
    await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: nonce, additionalData: header, tagLength: 128 },
      key,
      ciphertext,
    ),
  );
  if (plaintext[plaintext.length - 1] !== 2) throw new Error("missing padding delimiter");
  return JSON.parse(decoder.decode(plaintext.slice(0, -1)));
}

/* ------------------------------------------------------------------- setup */

const owner = await seedTenant({
  email: "owner@automation-a.test",
  name: "Automation Owner",
  businessName: "Harbor & Co",
  industry: "Professional Services",
});
const other = await seedTenant({
  email: "owner@automation-b.test",
  name: "Other Owner",
  businessName: "Southbank Clinic",
  industry: "Healthcare",
});
const member = await seedMember({
  businessId: owner.business.id,
  email: "member@automation-a.test",
  name: "Automation Member",
});
await seedGoogle(owner.business.id);

const anon = await request("/api/business/automations");
assert(anon.response.status === 401, "the Automation Center requires a session");

const memberRead = await request("/api/business/automations", { cookie: member.cookie });
assert(memberRead.response.status === 403, "a member cannot read owner automation controls");

const noCsrf = await request("/api/business/automations", {
  method: "POST",
  cookie: owner.cookie,
  body: { name: "No CSRF", actionKind: "gmail_digest" },
});
assert(noCsrf.response.status === 403, "creating an automation requires CSRF");

const badOrigin = await request("/api/business/automations", {
  method: "POST",
  cookie: owner.cookie,
  csrf: owner.csrf,
  origin: "https://evil.example",
  body: { name: "Bad origin", actionKind: "gmail_digest" },
});
assert(badOrigin.response.status === 403, "creating an automation rejects a foreign origin");

/* --------------------------------------------------------------- create/run */

const created = await request("/api/business/automations", {
  method: "POST",
  cookie: owner.cookie,
  csrf: owner.csrf,
  body: {
    name: "Morning inbox and agenda",
    description: "Reads important unread mail and today's calendar events.",
    actionKind: "inbox_calendar_brief",
    enabled: true,
  },
});
assert(created.response.status === 201, "the owner creates a real automation");
assert(created.payload.automation.id, "the automation has a stored id");
assert(created.payload.automation.companyName === "Harbor & Co", "the company name is returned with the automation");
assert(created.payload.automation.triggerKind === "manual", "a manual automation has no schedule");
assert(created.payload.automation.status === "untested", "a new automation is not called healthy");
const automationId = created.payload.automation.id;

const audit = await d1
  .prepare("SELECT * FROM audit_log WHERE business_id = ? AND action = 'automation.created'")
  .bind(owner.business.id)
  .first();
assert(Boolean(audit), "creating an automation is audited");

const run = await request(`/api/business/automations/${automationId}/run`, {
  method: "POST",
  cookie: owner.cookie,
  csrf: owner.csrf,
});
assert(run.response.status === 200, "the owner manually triggers the automation");
assert(run.payload.run?.status === "completed", "the manual run completed");
assert(run.payload.run?.result?.gmail?.count === 2, "the Gmail read returned the stored message count");
assert(run.payload.run?.result?.calendar?.count === 1, "the Calendar read returned the stored event count");
assert(String(run.payload.run?.summary || "").includes("Morning brief"), "the deterministic brief is stored as the result");

const detail = await request(`/api/business/automations/${automationId}`, { cookie: owner.cookie });
assert(detail.response.status === 200, "the owner opens automation details");
assert(detail.payload.automation.lastSuccessAt, "the successful run updates last success");
assert(detail.payload.automation.status === "healthy", "a succeeded run makes the automation healthy");
assert(detail.payload.runs.length === 1, "the execution history is persisted");
assert(detail.payload.runs[0].summary.includes("Morning brief"), "the run history returns the stored summary");
assert(detail.payload.companyName === undefined, "the detail uses the automation's company field");

const integrationsView = await request("/api/business/integrations", { cookie: owner.cookie });
assert(integrationsView.response.status === 200, "the integrations page loads for the owner");
assert(
  Array.isArray(integrationsView.payload.usage) &&
    integrationsView.payload.usage.some((row) => row.automationId === automationId),
  "the integrations page lists the automation that uses a provider",
);

const missingConnection = await request("/api/business/automations", {
  method: "POST",
  cookie: other.cookie,
  csrf: other.csrf,
  body: { name: "No mailbox yet", actionKind: "gmail_digest", enabled: true },
});
assert(missingConnection.response.status === 409, "an automation cannot start without its integration");
assert(
  missingConnection.payload.error.code === "INTEGRATION_NOT_CONNECTED",
  "the missing-integration error names the reason",
);
assert(
  (missingConnection.payload.error.detail?.missing || []).length > 0,
  "the error says which connection is missing",
);

/* -------------------------------------------------------------- scheduling */

const scheduled = await request("/api/business/automations", {
  method: "POST",
  cookie: owner.cookie,
  csrf: owner.csrf,
  body: {
    name: "Hourly inbox watch",
    actionKind: "gmail_digest",
    enabled: true,
    schedule: { type: "interval", minutes: 60 },
  },
});
assert(scheduled.response.status === 201, "the owner creates a scheduled automation");
assert(scheduled.payload.automation.nextRunAt, "a scheduled automation stores its next run");
const scheduledId = scheduled.payload.automation.id;

const key = await request("/api/business/automations/scheduler", {
  method: "POST",
  cookie: owner.cookie,
  csrf: owner.csrf,
});
assert(key.response.status === 200, "the owner issues a scheduler key");
assert(key.payload.token && key.payload.token.length >= 40, "the scheduler key is high entropy");
assert(key.payload.header === "x-avenoris-scheduler-key", "the scheduler key travels in a header");
const storedKey = await d1
  .prepare("SELECT token_hash FROM automation_scheduler WHERE business_id = ?")
  .bind(owner.business.id)
  .first();
assert(storedKey?.token_hash && storedKey.token_hash !== key.payload.token, "only a hash of the scheduler key is stored");

await d1
  .prepare("UPDATE automations SET next_run_at = ? WHERE id = ?")
  .bind(new Date(Date.now() - 60_000).toISOString(), scheduledId)
  .run();

const deniedTick = await request(`/api/automations/tick?workspace=${owner.business.id}`, {
  method: "POST",
  cookie: owner.cookie,
  headers: { "x-avenoris-scheduler-key": "wrong-key" },
});
assert(deniedTick.response.status === 401, "an invalid scheduler key is rejected");

const tick = await request(`/api/automations/tick?workspace=${owner.business.id}`, {
  method: "POST",
  headers: { "x-avenoris-scheduler-key": key.payload.token },
});
assert(tick.response.status === 200, "the external cron tick is accepted");
assert(tick.payload.ran === 1 && tick.payload.completed === 1, "the due automation ran once");
const afterTick = await d1
  .prepare("SELECT next_run_at, last_success_at, consecutive_failures FROM automations WHERE id = ?")
  .bind(scheduledId)
  .first();
assert(Date.parse(afterTick.next_run_at) > Date.now(), "the claim moved the next run forward");
assert(afterTick.last_success_at, "the scheduled run is recorded as a success");
const schedulerRow = await d1
  .prepare("SELECT * FROM automation_scheduler WHERE business_id = ?")
  .bind(owner.business.id)
  .first();
assert(schedulerRow.last_tick_at && schedulerRow.tick_count >= 1, "the scheduler heartbeat is persisted");

const emptyTick = await request(`/api/automations/tick?workspace=${owner.business.id}`, {
  method: "POST",
  headers: { "x-avenoris-scheduler-key": key.payload.token },
});
assert(emptyTick.response.status === 200 && emptyTick.payload.due === 0, "a second tick does not duplicate a run");
const afterCron = await request("/api/business/automations", { cookie: owner.cookie });
assert(afterCron.payload.scheduler.lastTickSource === "cron", "the heartbeat records the cron source");
assert(afterCron.payload.scheduler.state === "active", "a cron tick marks the scheduler live");
assert(afterCron.payload.scheduler.tickCount >= 2, "an idle tick still records a heartbeat");

const manualTick = await request("/api/business/automations/tick", {
  method: "POST",
  cookie: owner.cookie,
  csrf: owner.csrf,
});
assert(manualTick.response.status === 200, "the owner can run due work manually");
const afterManual = await request("/api/business/automations", { cookie: owner.cookie });
assert(afterManual.payload.scheduler.lastTickSource === "manual", "a manual tick records its real source");
assert(afterManual.payload.scheduler.state === "manual", "a manual tick is not reported as a live cron");
assert(
  afterManual.payload.automations.find((row) => row.id === scheduledId)?.operational === false,
  "a manual tick does not make a scheduled automation operational",
);

const cronAgain = await request(`/api/automations/tick?workspace=${owner.business.id}`, {
  method: "POST",
  headers: { "x-avenoris-scheduler-key": key.payload.token },
});
assert(cronAgain.response.status === 200, "the cron works after a manual tick");
const afterCronAgain = await request("/api/business/automations", { cookie: owner.cookie });
assert(afterCronAgain.payload.scheduler.state === "active", "a cron tick restores the verified state");

const off = await request(`/api/business/automations/${scheduledId}`, {
  method: "PATCH",
  cookie: owner.cookie,
  csrf: owner.csrf,
  body: { enabled: false },
});
assert(off.response.status === 200, "the owner can switch the automation off");
assert(off.payload.automation.enabled === false, "the stored enabled flag is false");
assert(off.payload.automation.nextRunAt === null, "switching off clears the next scheduled run");
const storedOff = await d1
  .prepare("SELECT enabled, next_run_at FROM automations WHERE id = ?")
  .bind(scheduledId)
  .first();
assert(storedOff.enabled === 0 && storedOff.next_run_at === null, "the backend state matches the switch");

/* -------------------------------------------------------------- failure */

await d1.prepare("DELETE FROM integrations WHERE business_id = ?").bind(owner.business.id).run();
const failedRun = await request(`/api/business/automations/${automationId}/run`, {
  method: "POST",
  cookie: owner.cookie,
  csrf: owner.csrf,
});
assert(failedRun.response.status === 200, "a failing manual run returns its stored error");
assert(failedRun.payload.run?.status === "failed", "the missing integration fails the run");
assert(failedRun.payload.run?.errorCode, "the failure stores its code");
const failedDetail = await request(`/api/business/automations/${automationId}`, { cookie: owner.cookie });
assert(failedDetail.payload.automation.status === "failing", "a failed run makes the automation failing");
assert(failedDetail.payload.automation.lastError, "the error is visible on the automation");
assert(failedDetail.payload.automation.consecutiveFailures === 1, "the failure count is stored");
assert(failedDetail.payload.runs.length === 2, "the failed run is kept in the history");
assert(failedDetail.payload.automation.operational === false, "a failing automation is not reported operational");
const refusedConnection = await request("/api/business/automations", {
  method: "POST",
  cookie: owner.cookie,
  csrf: owner.csrf,
  body: { name: "Calendar with no connection", actionKind: "calendar_agenda", enabled: true },
});
assert(refusedConnection.response.status === 409, "activation is refused while the integration is missing");
assert(
  refusedConnection.payload.error.code === "INTEGRATION_NOT_CONNECTED",
  "the refusal names the missing integration",
);
const refusedStored = await d1
  .prepare("SELECT COUNT(*) AS count FROM automations WHERE business_id = ? AND name = ?")
  .bind(owner.business.id, "Calendar with no connection")
  .first();
assert(Number(refusedStored.count) === 0, "a refused activation stores no automation definition");
const disconnectedRun = await request("/api/business/automations", {
  method: "POST",
  cookie: owner.cookie,
  csrf: owner.csrf,
  body: { name: "Calendar with no connection", actionKind: "calendar_agenda", enabled: false },
});
assert(disconnectedRun.response.status === 201, "an automation can be stored while switched off");
assert(
  disconnectedRun.payload.automation.connectionMissing === true,
  "the missing connection is explicit on a stored definition",
);
assert(disconnectedRun.payload.automation.operational === false, "a disconnected automation is not operational");
const enableRefused = await request(`/api/business/automations/${disconnectedRun.payload.automation.id}`, {
  method: "PATCH",
  cookie: owner.cookie,
  csrf: owner.csrf,
  body: { enabled: true },
});
assert(enableRefused.response.status === 409, "switching on the same automation is refused later too");

await seedGoogle(owner.business.id);
const retryAuto = await request("/api/business/automations", {
  method: "POST",
  cookie: owner.cookie,
  csrf: owner.csrf,
  body: {
    name: "Retry proof automation",
    actionKind: "gmail_digest",
    enabled: true,
    schedule: { type: "interval", minutes: 60 },
  },
});
const retryId = retryAuto.payload.automation.id;
/* The definition was created while Gmail was connected. Dropping the
   connection afterwards is what a revoked token looks like, and the retry path
   must still work. */
await d1.prepare("DELETE FROM integrations WHERE business_id = ?").bind(owner.business.id).run();
await d1
  .prepare("UPDATE automations SET next_run_at = ? WHERE id = ?")
  .bind(new Date(Date.now() - 60_000).toISOString(), retryId)
  .run();
const retryTickOne = await request(`/api/automations/tick?workspace=${owner.business.id}`, {
  method: "POST",
  headers: { "x-avenoris-scheduler-key": key.payload.token },
});
assert(retryTickOne.payload.failed >= 1, "the first scheduled attempt is recorded as failed");
const retryFirst = await request(`/api/business/automations/${retryId}`, { cookie: owner.cookie });
assert(retryFirst.payload.runs[0]?.trigger === "schedule", "a first scheduled run is labelled schedule");
assert(retryFirst.payload.automation.retry?.scheduled === true, "the server schedules a retry after the first failure");

await d1
  .prepare("UPDATE automations SET next_run_at = ? WHERE id = ?")
  .bind(new Date(Date.now() - 60_000).toISOString(), retryId)
  .run();
const retryOverdue = await request(`/api/business/automations/${retryId}`, { cookie: owner.cookie });
assert(retryOverdue.payload.automation.retry?.pending === true, "an overdue retry is still pending");
assert(retryOverdue.payload.automation.retry?.overdue === true, "an overdue retry is marked overdue, not exhausted");
assert(retryOverdue.payload.automation.retry?.scheduled === false, "an overdue retry is not shown as future-scheduled");
const retryTickTwo = await request(`/api/automations/tick?workspace=${owner.business.id}`, {
  method: "POST",
  headers: { "x-avenoris-scheduler-key": key.payload.token },
});
assert(retryTickTwo.payload.due >= 1, "the retry becomes due after its delay");
const retrySecond = await request(`/api/business/automations/${retryId}`, { cookie: owner.cookie });
assert(retrySecond.payload.runs[0]?.trigger === "retry", "the retry is labelled as a retry in history");
assert(retrySecond.payload.runs[0]?.attempt === 2, "the retry stores its attempt number");
assert(retrySecond.payload.automation.retry?.scheduled === false, "no retry is scheduled after the last attempt");
assert(retrySecond.payload.automation.retry?.pending === false, "an exhausted retry is not left pending");

const failureEvent = await d1
  .prepare("SELECT * FROM notification_events WHERE business_id = ? AND category = 'automation_failed'")
  .bind(owner.business.id)
  .first();
assert(Boolean(failureEvent), "the automation failure creates a notification event");
assert(failureEvent.status === "no_subscription", "push delivery is honestly reported as unavailable without a device");

/* ------------------------------------------- assistant creates a real one */

const assistantBlocked = await request("/api/business/assistant", {
  method: "POST",
  cookie: owner.cookie,
  csrf: owner.csrf,
  body: {
    instruction:
      "Create an automation that checks my important Gmail messages every morning and checks my Google Calendar for today's events.",
  },
});
assert(assistantBlocked.response.status === 200, "the assistant answers an automation request");
assert(assistantBlocked.payload.ok === true, "the missing integration is an honest answer, not a crash");
assert(
  Array.isArray(assistantBlocked.payload.missingIntegrations) &&
    assistantBlocked.payload.missingIntegrations.length === 2,
  "the assistant reports both missing Google connections",
);
assert(
  !assistantBlocked.payload.automation,
  "nothing is created while the integrations are missing",
);

const assistantWrite = await request("/api/business/assistant", {
  method: "POST",
  cookie: owner.cookie,
  csrf: owner.csrf,
  body: {
    instruction: "Create an automation that sends an email to my clients every morning.",
  },
});
assert(assistantWrite.response.status === 200, "the assistant answers a write-action automation request");
assert(assistantWrite.payload.blocked === true, "a write action is blocked instead of turned into a read-only automation");
assert(!assistantWrite.payload.automation, "no automation is stored for a blocked write action");

await seedGoogle(owner.business.id);
const assistantCreated = await request("/api/business/assistant", {
  method: "POST",
  cookie: owner.cookie,
  csrf: owner.csrf,
  body: {
    instruction:
      "Create an automation that checks my important Gmail messages every morning and checks my Google Calendar for today's events.",
  },
});
assert(assistantCreated.response.status === 200, "the assistant creates the automation after the integrations connect");
assert(assistantCreated.payload.automation?.id, "the assistant returns a stored automation");
assert(
  assistantCreated.payload.automation?.actionKind === "inbox_calendar_brief",
  "the assistant selects the Gmail and Calendar brief",
);
assert(
  assistantCreated.payload.automation?.schedule?.type === "daily" &&
    assistantCreated.payload.automation?.schedule?.time === "07:00",
  "every morning becomes a stored daily schedule",
);
assert(assistantCreated.payload.automation?.enabled === true, "the created automation is switched on");
assert(assistantCreated.payload.automation?.companyName === "Harbor & Co", "the assistant's automation is tied to the company");
const assistantRow = await d1
  .prepare("SELECT * FROM automations WHERE id = ?")
  .bind(assistantCreated.payload.automation.id)
  .first();
assert(Boolean(assistantRow), "the assistant's automation exists as a real row");
assert(assistantRow.next_run_at, "the assistant's schedule has a real next run");

/* ------------------------------------------------------------------- push */

const notificationSettings = await request("/api/business/notifications", { cookie: owner.cookie });
assert(notificationSettings.response.status === 200, "the owner reads notification settings");
assert(notificationSettings.payload.configured === true, "the server generates a VAPID key pair");
assert(fromBase64url(notificationSettings.payload.vapidPublic).length === 65, "the VAPID public key is a P-256 point");
assert(notificationSettings.payload.categories.length >= 6, "notification categories are published");

const clientKeys = await crypto.subtle.generateKey(
  { name: "ECDH", namedCurve: "P-256" },
  true,
  ["deriveBits"],
);
const clientPublic = new Uint8Array(await crypto.subtle.exportKey("raw", clientKeys.publicKey));
const authSecret = crypto.getRandomValues(new Uint8Array(16));
const subscription = {
  endpoint: "https://push.example.test/sub/device-1",
  expirationTime: null,
  keys: { p256dh: base64url(clientPublic), auth: base64url(authSecret) },
};

const subscribed = await request("/api/business/notifications/subscribe", {
  method: "POST",
  cookie: owner.cookie,
  csrf: owner.csrf,
  body: { subscription },
});
assert(subscribed.response.status === 200, "the browser subscription is stored");
const storedSub = await d1
  .prepare("SELECT * FROM push_subscriptions WHERE business_id = ? LIMIT 1")
  .bind(owner.business.id)
  .first();
assert(storedSub?.status === "active", "the stored subscription is active");
assert(!JSON.stringify(storedSub).includes("private"), "no private key is stored with the subscription");

const testPush = await request("/api/business/notifications/test", {
  method: "POST",
  cookie: owner.cookie,
  csrf: owner.csrf,
});
assert(testPush.response.status === 200, "the owner sends a real test push");
assert(testPush.payload.delivered === 1, "the push service accepted the message");
assert(push.requests.length === 1, "exactly one push request was made");
const pushRequest = push.requests[0];
assert(String(pushRequest.headers.authorization).startsWith("vapid t="), "the push uses a VAPID authorization header");
assert(String(pushRequest.headers.authorization).includes(`, k=${notificationSettings.payload.vapidPublic}`), "the VAPID public key is sent");
assert(pushRequest.headers["content-encoding"] === "aes128gcm", "the payload uses aes128gcm");
const decrypted = await decryptPush(pushRequest.body, clientKeys.privateKey, clientPublic, authSecret);
assert(decrypted.title.includes("Test notification"), "the encrypted push decrypts to the real title");
assert(decrypted.url === "/os/#notifications", "the push carries a deep link");

const testEvent = await d1
  .prepare("SELECT * FROM notification_events WHERE business_id = ? AND status = 'sent'")
  .bind(owner.business.id)
  .first();
assert(Boolean(testEvent), "the delivered notification is recorded");
assert(testEvent.delivered === 1 && testEvent.attempted === 1, "the delivery counts are stored");
assert(testEvent.confirmed_at === null, "a sent push is not yet confirmed by the device");

const receipt = await request("/api/notifications/receipt", {
  method: "POST",
  body: { eventId: testEvent.id, endpoint: storedSub.endpoint },
});
assert(receipt.response.status === 200, "the service worker posts a delivery receipt");
assert(receipt.payload.confirmed === true, "the server accepts the receipt from the subscribed device");
const confirmedRow = await d1
  .prepare("SELECT * FROM notification_events WHERE id = ?")
  .bind(testEvent.id)
  .first();
assert(Boolean(confirmedRow.confirmed_at), "the event is marked as confirmed on the device");
assert(confirmedRow.confirmed_count === 1, "the first receipt is counted once");
const firstConfirmedAt = confirmedRow.confirmed_at;

const repeatReceipt = await request("/api/notifications/receipt", {
  method: "POST",
  body: { eventId: testEvent.id, endpoint: storedSub.endpoint },
});
const repeatedRow = await d1
  .prepare("SELECT * FROM notification_events WHERE id = ?")
  .bind(testEvent.id)
  .first();
assert(repeatReceipt.payload.confirmed === true, "a repeated receipt is accepted without error");
assert(repeatedRow.confirmed_count === 2, "a repeated receipt is counted separately");
assert(repeatedRow.confirmed_at === firstConfirmedAt, "a repeated receipt keeps the first confirmation time");

const foreignReceipt = await request("/api/notifications/receipt", {
  method: "POST",
  body: { eventId: testEvent.id, endpoint: "https://push.example.test/sub/other-device" },
});
assert(foreignReceipt.payload.confirmed === false, "a receipt from an unknown device is refused");
const unknownEvent = await request("/api/notifications/receipt", {
  method: "POST",
  body: { eventId: "00000000-0000-4000-8000-000000000000", endpoint: storedSub.endpoint },
});
assert(unknownEvent.payload.confirmed === false, "a receipt for an unknown event is refused");

const pendingId = crypto.randomUUID();
await d1
  .prepare(
    `INSERT INTO notification_events
       (id, business_id, category, dedupe_key, title, body, url, severity, status,
        delivered, attempted, confirmed_count, created_at)
     VALUES (?, ?, 'automation_failed', ?, 'Pending event', '', '/os/#automations',
        'warning', 'pending', 0, 0, 0, ?)`,
  )
  .bind(pendingId, owner.business.id, `pending:${pendingId}`, new Date().toISOString())
  .run();
const earlyReceipt = await request("/api/notifications/receipt", {
  method: "POST",
  body: { eventId: pendingId, endpoint: storedSub.endpoint },
});
assert(earlyReceipt.payload.confirmed === true, "a receipt that arrives before the sent update is kept");
const earlyRow = await d1
  .prepare("SELECT * FROM notification_events WHERE id = ?")
  .bind(pendingId)
  .first();
assert(Boolean(earlyRow.confirmed_at), "the early receipt still marks the event confirmed");

/* --------------------------------------------------- Google Sheets data */

const gmailHealthCheck = await request("/api/business/integrations/google_gmail_read/health", {
  method: "POST",
  cookie: owner.cookie,
  csrf: owner.csrf,
});
assert(gmailHealthCheck.response.status === 200, "the owner runs a health check on the read-only Gmail connection");
assert(gmailHealthCheck.payload.status === "connected", "the read-only Gmail connection is connected after a real API answer");
assert(gmailHealthCheck.payload.health?.verified === true, "the Gmail health check is marked verified");
const calendarHealthCheck = await request("/api/business/integrations/google_calendar_read/health", {
  method: "POST",
  cookie: owner.cookie,
  csrf: owner.csrf,
});
assert(calendarHealthCheck.payload.status === "connected", "the read-only Calendar connection is connected after a real API answer");
assert(calendarHealthCheck.payload.health?.verified === true, "the Calendar health check is marked verified");

await seedSheets(owner.business.id, sheetTestId);
const sheetCatalog = await request("/api/business/integrations", { cookie: owner.cookie });
const sheetReadEntry = sheetCatalog.payload.catalog.find((entry) => entry.id === "google_sheets_read");
const sheetWriteEntry = sheetCatalog.payload.catalog.find((entry) => entry.id === "google_sheets_write");
assert(
  JSON.stringify(sheetReadEntry.scopes) === JSON.stringify(["https://www.googleapis.com/auth/spreadsheets.readonly"]),
  "Sheets read requests only spreadsheets.readonly",
);
assert(
  JSON.stringify(sheetWriteEntry.scopes) === JSON.stringify(["https://www.googleapis.com/auth/spreadsheets"]),
  "Sheets write requests the separate write scope",
);
const sheetsHealthCheck = await request("/api/business/integrations/google_sheets_read/health", {
  method: "POST",
  cookie: owner.cookie,
  csrf: owner.csrf,
});
assert(sheetsHealthCheck.response.status === 200, "the owner runs a health check on the Sheets read connection");
assert(sheetsHealthCheck.payload.status === "connected", "Sheets read is connected only after a real Sheets read");
assert(sheetsHealthCheck.payload.health?.verified === true, "the Sheets read health check is marked verified");
assert(sheetAppends.length === 0, "the Sheets health check does not append");
const sheetsWriteHealth = await request("/api/business/integrations/google_sheets_write/health", {
  method: "POST",
  cookie: owner.cookie,
  csrf: owner.csrf,
});
assert(sheetsWriteHealth.payload.status === "connected", "Sheets write is checked with a real Sheets read");
assert(sheetsWriteHealth.payload.health?.verified === true, "the Sheets write health check is marked verified");
const sheetScopes = JSON.stringify(["https://www.googleapis.com/auth/userinfo.email"]);
await d1
  .prepare("UPDATE integrations SET scopes_json = ? WHERE business_id = ? AND provider = 'google_sheets_read'")
  .bind(sheetScopes, owner.business.id)
  .run();
const sheetsMissingScope = await request("/api/business/integrations/google_sheets_read/health", {
  method: "POST",
  cookie: owner.cookie,
  csrf: owner.csrf,
});
assert(sheetsMissingScope.payload.status === "error", "a Sheets read token without the Sheets scope is not connected");
assert(sheetsMissingScope.payload.health?.verified === false, "the missing read scope is reported as unverified");
await d1
  .prepare("UPDATE integrations SET scopes_json = ? WHERE business_id = ? AND provider = 'google_sheets_read'")
  .bind(JSON.stringify(["https://www.googleapis.com/auth/spreadsheets.readonly"]), owner.business.id)
  .run();
const sheetRead = await request("/api/business/integrations/google_sheets_read/read", {
  method: "POST",
  cookie: owner.cookie,
  csrf: owner.csrf,
  body: { spreadsheetId: sheetTestId, range: "Sheet1!A1:B2" },
});
assert(sheetRead.response.status === 200, "the owner reads rows from a connected Google Sheet");
assert(sheetRead.payload.rowCount === 2, "every returned sheet row is counted");
assert(sheetRead.payload.rows[0][0] === "Name", "the sheet cells come back in order");
const writeAttemptOnRead = await request(
  "/api/business/integrations/google_sheets_read/request",
  {
    method: "POST",
    cookie: owner.cookie,
    csrf: owner.csrf,
    body: { spreadsheetId: sheetTestId, range: "Sheet1!A1", values: [["No", "Write"]] },
  },
);
assert(writeAttemptOnRead.response.status === 400, "a read connection cannot request a write");
const sheetWriteRequest = await request(
  "/api/business/integrations/google_sheets_write/request",
  {
    method: "POST",
    cookie: owner.cookie,
    csrf: owner.csrf,
    body: { spreadsheetId: sheetTestId, range: "Sheet1!A1", values: [["Test customer", "New"]] },
  },
);
assert(sheetWriteRequest.payload.requiresApproval === true, "a Sheets write returns an approval request");
assert(Boolean(sheetWriteRequest.payload.requestId), "the write request has an id");
assert(sheetAppends.length === 0, "requesting a write does not call Google");
const storedWrite = await d1
  .prepare("SELECT * FROM sheet_write_requests WHERE id = ?")
  .bind(sheetWriteRequest.payload.requestId)
  .first();
assert(Boolean(storedWrite), "the write request is stored");
assert(/^[a-f0-9]{64}$/.test(storedWrite.payload_hash), "only a payload hash is stored");
assert(!JSON.stringify(storedWrite).includes("Test customer"), "sheet values are not stored with the request");
const changedApproval = await request(
  "/api/business/integrations/google_sheets_write/approve",
  {
    method: "POST",
    cookie: owner.cookie,
    csrf: owner.csrf,
    body: {
      requestId: sheetWriteRequest.payload.requestId,
      spreadsheetId: sheetTestId,
      range: "Sheet1!A1",
      values: [["Changed", "Payload"]],
    },
  },
);
assert(changedApproval.response.status === 409, "changed values cannot use the original approval");
assert(sheetAppends.length === 0, "a changed payload does not reach Google");
const sheetAppend = await request(
  "/api/business/integrations/google_sheets_write/approve",
  {
    method: "POST",
    cookie: owner.cookie,
    csrf: owner.csrf,
    body: {
      requestId: sheetWriteRequest.payload.requestId,
      spreadsheetId: sheetTestId,
      range: "Sheet1!A1",
      values: [["Test customer", "New"]],
    },
  },
);
assert(sheetAppend.response.status === 200, "the owner approves and appends the exact stored request");
assert(sheetAppend.payload.updatedRows === 1, "Google confirms the appended row");
assert(sheetAppends.length === 1, "exactly one append request reached Google");
assert(sheetAppends[0].values[0][1] === "New", "the append body carries only the approved values");
const replayApproval = await request(
  "/api/business/integrations/google_sheets_write/execute",
  {
    method: "POST",
    cookie: owner.cookie,
    csrf: owner.csrf,
    body: {
      requestId: sheetWriteRequest.payload.requestId,
      spreadsheetId: sheetTestId,
      range: "Sheet1!A1",
      values: [["Test customer", "New"]],
    },
  },
);
assert(replayApproval.response.status === 409, "an executed write approval cannot be replayed");
assert(sheetAppends.length === 1, "a replayed approval does not write again");
const badSheet = await request("/api/business/integrations/google_sheets_read/read", {
  method: "POST",
  cookie: owner.cookie,
  csrf: owner.csrf,
  body: { spreadsheetId: "https://evil.example/steal", range: "A1:B2" },
});
assert(badSheet.response.status === 400, "an invalid spreadsheet id is refused before any Google call");
assert(sheetAppends.length === 1, "the refused read made no Google call");
const longCell = await request(
  "/api/business/integrations/google_sheets_write/request",
  {
    method: "POST",
    cookie: owner.cookie,
    csrf: owner.csrf,
    body: { spreadsheetId: sheetTestId, range: "Sheet1!A1", values: [["x".repeat(1001)]] },
  },
);
assert(longCell.response.status === 400, "a cell above the limit is refused, not truncated");
assert(sheetAppends.length === 1, "the long cell made no Google call");

/* ---------------------------------------------------------- preferences */

const prefs = await request("/api/business/notifications/preferences", {
  method: "PUT",
  cookie: owner.cookie,
  csrf: owner.csrf,
  body: { categories: { automation_failed: false } },
});
assert(prefs.response.status === 200, "the owner saves notification preferences");
assert(prefs.payload.categories.automation_failed === false, "the disabled category is stored");

const secondFailing = await request("/api/business/automations", {
  method: "POST",
  cookie: owner.cookie,
  csrf: owner.csrf,
  body: { name: "Second failing automation", actionKind: "calendar_agenda", enabled: true },
});
assert(secondFailing.response.status === 201, "the second automation starts while Google is connected");
/* Losing the connection after activation is the real revoked-token case. */
await d1.prepare("DELETE FROM integrations WHERE business_id = ?").bind(owner.business.id).run();
const secondRun = await request(`/api/business/automations/${secondFailing.payload.automation.id}/run`, {
  method: "POST",
  cookie: owner.cookie,
  csrf: owner.csrf,
});
assert(secondRun.payload.run?.status === "failed", "the second automation fails without Google");
const suppressed = await d1
  .prepare(
    "SELECT * FROM notification_events WHERE business_id = ? AND category = 'automation_failed' AND status = 'suppressed'",
  )
  .bind(owner.business.id)
  .first();
assert(Boolean(suppressed), "a disabled category is recorded as suppressed, not sent");

/* ------------------------------------------------------ expired device */

push.mode = "expired";
const expired = await request("/api/business/notifications/test", {
  method: "POST",
  cookie: owner.cookie,
  csrf: owner.csrf,
});
assert(expired.response.status === 200, "an expired endpoint does not break the request");
assert(expired.payload.delivered === 0, "the expired endpoint delivers nothing");
assert(expired.payload.event?.status === "failed", "the failed delivery is recorded");
const expiredRow = await d1
  .prepare("SELECT status FROM push_subscriptions WHERE business_id = ?")
  .bind(owner.business.id)
  .first();
assert(expiredRow.status === "expired", "HTTP 410 marks the subscription expired");
push.mode = "ok";

/* ------------------------------------------------------- key rotation */

const rotatedKey = await request("/api/business/automations/scheduler", {
  method: "POST",
  cookie: owner.cookie,
  csrf: owner.csrf,
});
assert(rotatedKey.response.status === 200, "the owner can rotate the scheduler key");
const afterRotation = await request("/api/business/automations", { cookie: owner.cookie });
assert(afterRotation.payload.scheduler.state === "never", "rotation clears the old heartbeat proof");
assert(afterRotation.payload.scheduler.tickCount === 0, "rotation resets the old tick count");
const oldKeyRejected = await request(`/api/automations/tick?workspace=${owner.business.id}`, {
  method: "POST",
  headers: { "x-avenoris-scheduler-key": key.payload.token },
});
assert(oldKeyRejected.response.status === 401, "the old scheduler key stops working immediately");
const newKeyAccepted = await request(`/api/automations/tick?workspace=${owner.business.id}`, {
  method: "POST",
  headers: { "x-avenoris-scheduler-key": rotatedKey.payload.token },
});
assert(newKeyAccepted.response.status === 200, "the rotated key is accepted by the cron");

/* --------------------------------------------------------- tenant isolation */

const otherList = await request("/api/business/automations", { cookie: other.cookie });
assert(otherList.response.status === 200, "tenant B reads its own Automation Center");
assert(otherList.payload.automations.length === 0, "tenant B cannot see tenant A automations");
const crossRun = await request(`/api/business/automations/${automationId}/run`, {
  method: "POST",
  cookie: other.cookie,
  csrf: other.csrf,
});
assert(crossRun.response.status === 404, "tenant B cannot run tenant A's automation");
const crossDelete = await request(`/api/business/automations/${automationId}`, {
  method: "DELETE",
  cookie: other.cookie,
  csrf: other.csrf,
});
assert(crossDelete.response.status === 404, "tenant B cannot delete tenant A's automation");

/* -------------------------------------------------------- paid provider */

const blockedChain = resolveProviderChain(
  {
    AI_PROVIDER: "anthropic",
    ANTHROPIC_BASE_URL: "https://api.kunavo.test",
    ANTHROPIC_API_KEY: "test",
    ANTHROPIC_MODELS: "claude-sonnet-5",
    AI_DISABLED_AGENTS: "",
  },
  { purpose: "chat" },
);
assert(blockedChain.configured === false, "Claude alone is not selected without approval");
assert(blockedChain.paidApprovalRequired === true, "the blocked paid provider is reported");
assert(blockedChain.chain[0].paidBlocked === true, "the paid provider is visibly blocked");
const envOverrideChain = resolveProviderChain(
  {
    AI_PROVIDER: "anthropic",
    AI_ALLOW_PAID: "true",
    ANTHROPIC_BASE_URL: "https://api.kunavo.test",
    ANTHROPIC_API_KEY: "test",
    ANTHROPIC_MODELS: "claude-sonnet-5",
    AI_DISABLED_AGENTS: "",
  },
  { purpose: "chat" },
);
assert(envOverrideChain.paidAllowed === false, "AI_ALLOW_PAID is not a standing paid bypass");
assert(
  envOverrideChain.configured === false,
  "a paid provider stays blocked without a per-run approval",
);
const approvedChain = resolveProviderChain(
  {
    AI_PROVIDER: "anthropic",
    ANTHROPIC_BASE_URL: "https://api.kunavo.test",
    ANTHROPIC_API_KEY: "test",
    ANTHROPIC_MODELS: "claude-sonnet-5",
    AI_DISABLED_AGENTS: "",
  },
  { purpose: "chat", allowPaid: true },
);
assert(approvedChain.configured === true, "an explicit approval enables the paid provider");
assert(approvedChain.usable[0].id === "anthropic", "the approved paid provider is usable");
const agentChain = resolveProviderChain(
  {
    AI_PROVIDER: "anthropic",
    ANTHROPIC_BASE_URL: "https://api.kunavo.test",
    ANTHROPIC_API_KEY: "test",
    ANTHROPIC_MODELS: "claude-sonnet-5",
    AI_DISABLED_AGENTS: "",
  },
  { purpose: "agent", allowPaid: true },
);
assert(agentChain.usable[0]?.id === "pollinations", "an agent approval still selects a free provider");
assert(
  !agentChain.chain.some((entry) => entry.id === "anthropic"),
  "agent work excludes Claude even with an approval",
);

const approval = await request("/api/business/ai/paid-approval", {
  method: "POST",
  cookie: owner.cookie,
  csrf: owner.csrf,
});
assert(approval.response.status === 200, "the owner can approve one paid run");
assert(approval.payload.approval?.singleUse === true, "the approval is single-use");
const approvalRow = await d1
  .prepare("SELECT * FROM paid_ai_approvals WHERE business_id = ?")
  .bind(owner.business.id)
  .first();
assert(Boolean(approvalRow) && !approvalRow.used_at, "the approval is stored unused");
const noOwnerApproval = await request("/api/business/ai/paid-approval", {
  method: "POST",
  cookie: member.cookie,
  csrf: member.csrf,
});
assert(noOwnerApproval.response.status === 403, "a member cannot approve paid AI");

/* -------------------------------------------------- n8n automation path */

const n8nNow = new Date().toISOString();
await platformStore.upsertN8nConnection({
  id: crypto.randomUUID(),
  businessId: owner.business.id,
  baseUrl: "https://n8n.check.test",
  apiKeyEnc: await sealJson(env, { apiKey: "check-only-key" }),
  webhookSecretEnc: await sealJson(env, { webhookSecret: "check-only-secret-value" }),
  status: "connected",
  health: { verified: true },
  lastCheckedAt: n8nNow,
  userId: owner.user.id,
  now: n8nNow,
});
const checkWorkflow = await platformStore.createN8nWorkflow({
  id: crypto.randomUUID(),
  businessId: owner.business.id,
  name: "Check workflow",
  templateKey: "business-admin",
  remoteId: "wf-check-1",
  webhookPath: "test-automation",
  mode: "webhook",
  active: true,
  config: {},
  userId: owner.user.id,
  now: n8nNow,
});
const n8nCreated = await request("/api/business/automations", {
  method: "POST",
  cookie: owner.cookie,
  csrf: owner.csrf,
  body: {
    name: "n8n inquiry check",
    actionKind: "n8n_workflow",
    workflowId: checkWorkflow.id,
    payload: { email: "check@example.test", message: "A real request body" },
    enabled: true,
  },
});
assert(n8nCreated.response.status === 201, "an active mapped n8n workflow can be switched on");
const n8nRun = await request(`/api/business/automations/${n8nCreated.payload.automation.id}/run`, {
  method: "POST",
  cookie: owner.cookie,
  csrf: owner.csrf,
});
assert(n8nRun.payload.run?.status === "completed", "the n8n automation completes through the webhook");
assert(n8nRun.payload.run?.trigger === "manual", "the n8n run records its trigger instead of failing");
const n8nExecution = await d1
  .prepare("SELECT * FROM n8n_executions WHERE business_id = ? ORDER BY created_at DESC LIMIT 1")
  .bind(owner.business.id)
  .first();
const n8nStored = JSON.parse(n8nExecution?.result_json || "{}");
assert(n8nStored.status === 200, "the stored n8n execution keeps the real HTTP status");
const n8nSent = JSON.parse(lastWebhookBody || "{}");
assert(n8nSent.payload?.email === "check@example.test", "the stored payload reaches n8n");
assert(n8nSent.executionId === n8nExecution?.id, "the trigger body carries the execution id");

await platformStore.updateN8nWorkflow({
  businessId: owner.business.id,
  id: checkWorkflow.id,
  active: false,
  now: new Date().toISOString(),
});
const inactiveRefused = await request("/api/business/automations", {
  method: "POST",
  cookie: owner.cookie,
  csrf: owner.csrf,
  body: { name: "Paused workflow", actionKind: "n8n_workflow", workflowId: checkWorkflow.id, enabled: true },
});
assert(inactiveRefused.response.status === 409, "a paused mapping cannot be switched on");
assert(inactiveRefused.payload.error.code === "N8N_WORKFLOW_INACTIVE", "the paused mapping has its own error");

await platformStore.updateN8nWorkflow({
  businessId: owner.business.id,
  id: checkWorkflow.id,
  active: true,
  now: new Date().toISOString(),
});
await d1
  .prepare(
    "INSERT INTO n8n_remote_workflows (business_id, remote_id, name, active, synced_at) VALUES (?, ?, ?, 0, ?)",
  )
  .bind(owner.business.id, "wf-check-1", "Check workflow", new Date().toISOString())
  .run();
const liveRefused = await request("/api/business/automations", {
  method: "POST",
  cookie: owner.cookie,
  csrf: owner.csrf,
  body: { name: "Live state refused", actionKind: "n8n_workflow", workflowId: checkWorkflow.id, enabled: true },
});
assert(liveRefused.response.status === 409, "the live n8n state overrides a stale local flag");
assert(/n8n reports/.test(liveRefused.payload.error.message), "the refusal quotes the live n8n state");
const repoint = await request(`/api/business/automations/${n8nCreated.payload.automation.id}`, {
  method: "PATCH",
  cookie: owner.cookie,
  csrf: owner.csrf,
  body: { workflowId: checkWorkflow.id },
});
assert(repoint.response.status === 409, "an enabled automation cannot be repointed to a paused workflow");

console.log(`\nAutomation and push checks: ${passed} passed, 0 failed.`);
