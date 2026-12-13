/* Web Push for Avenoris.

   Real RFC 8030/8291/8292 delivery:
   - a VAPID P-256 key pair is generated once and its private half is sealed
     with the integration encryption key;
   - each message uses a fresh ephemeral ECDH key pair, HKDF-SHA256 and
     AES-128-GCM;
   - the push service is called server-side, so delivery does not depend on the
     owner's laptop, browser tab or an app from a store.

   An expired subscription (HTTP 404/410) is marked, never silently retried
   forever. Every attempt is stored with its outcome. If a subscription cannot
   be reached, the event still exists inside Avenoris. */

import { encryptionConfigured, openJson, sealJson } from "./crypto.js";

const encoder = new TextEncoder();
const PUSH_TTL_SECONDS = 3600;
const RECORD_SIZE = 4096;

export const NOTIFICATION_CATEGORIES = Object.freeze({
  lead_found: {
    label: "New potential customer",
    description: "Public research found a qualified business that may need automation.",
    default: true,
  },
  customer_request: {
    label: "New customer request",
    description: "A business asked for an Avenoris workspace. Platform owner only.",
    default: true,
  },
  proposal_review: {
    label: "Proposal needs review",
    description: "A customer submitted an automation proposal for an owner decision.",
    default: true,
  },
  workflow_validated: {
    label: "Workflow validation finished",
    description: "A proposal passed its delivery checks and can be activated.",
    default: true,
  },
  workflow_activated: {
    label: "Automation activated",
    description: "A workflow and its trigger were switched on.",
    default: true,
  },
  workflow_paused: {
    label: "Automation paused",
    description: "A workflow and its trigger were paused.",
    default: true,
  },
  automation_completed: {
    label: "Automation completed",
    description: "A scheduled or triggered automation finished successfully.",
    default: true,
  },
  automation_failed: {
    label: "Automation failed",
    description: "A scheduled or manual automation run failed.",
    default: true,
  },
  automation_repeated_failure: {
    label: "Automation keeps failing",
    description: "The same automation failed three times in a row.",
    default: true,
  },
  integration_disconnected: {
    label: "Integration disconnected",
    description: "A connected provider stopped accepting requests.",
    default: true,
  },
  approval_needed: {
    label: "Approval needed",
    description: "An agent, workflow or automation is waiting for your decision.",
    default: true,
  },
  agent_blocked: {
    label: "Agent blocked",
    description: "An agent task failed or was blocked and needs attention.",
    default: true,
  },
  critical_error: {
    label: "Critical system error",
    description: "A server-side error stopped real work.",
    default: true,
  },
  security_event: {
    label: "Security event",
    description: "A password, session or access change was recorded on your account.",
    default: true,
  },
  test_notification: {
    label: "Test notification",
    description: "A test push you requested from notification settings.",
    default: true,
  },
  task_completed: {
    label: "Task completed",
    description: "An agent task finished. Off by default because it is frequent.",
    default: false,
  },
});

export const NOTIFICATION_CATEGORY_IDS = Object.freeze(Object.keys(NOTIFICATION_CATEGORIES));

/* These events only exist in the platform owner's own desk. A customer must not
   see a switch for a message that can never be delivered to them. */
const PLATFORM_ONLY_CATEGORY_IDS = Object.freeze([
  "customer_request",
  "proposal_review",
  "workflow_validated",
]);

/* platform: only a user with platform_role = 'platform_owner'.
   customer: only a normal customer member of the business.
   business: every active member of the business. */
export const NOTIFICATION_AUDIENCES = Object.freeze(["platform", "customer", "business"]);

function normalizeAudience(value) {
  return NOTIFICATION_AUDIENCES.includes(value) ? value : "business";
}

function audienceClause(platformRole) {
  return platformRole === "platform_owner"
    ? "e.audience IN ('platform', 'business')"
    : "e.audience IN ('customer', 'business')";
}

export class PushError extends Error {
  constructor(code, message, status = 400, detail = null) {
    super(message);
    this.name = "PushError";
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
}

function nowIso() {
  return new Date().toISOString();
}

function base64url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64url(value) {
  const clean = String(value || "").replace(/-/g, "+").replace(/_/g, "/");
  const padded = clean + "=".repeat((4 - (clean.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function concat(...parts) {
  const length = parts.reduce((total, part) => total + part.length, 0);
  const out = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function uint32(value) {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value);
  return out;
}

async function hkdf({ salt, ikm, info, length }) {
  const key = await crypto.subtle.importKey("raw", ikm, { name: "HKDF" }, false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt, info },
    key,
    length * 8,
  );
  return new Uint8Array(bits);
}

async function sha256Hex(value) {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", encoder.encode(String(value))),
  );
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

/* --------------------------------------------------------------- VAPID keys */

function vapidSubject(env) {
  const origin = String(env?.APP_ORIGIN || "https://avenoris.tech").replace(/\/+$/, "");
  const host = (() => {
    try {
      return new URL(origin).hostname;
    } catch {
      return "avenoris.tech";
    }
  })();
  return typeof env?.PUSH_VAPID_SUBJECT === "string" && /^(mailto:|https:)/.test(env.PUSH_VAPID_SUBJECT)
    ? env.PUSH_VAPID_SUBJECT
    : `mailto:owner@${host}`;
}

/* A deployment may hold one VAPID pair in secrets. That key never enters D1.
   When both values are absent, the per-workspace generated pair is used. A
   partial or malformed pair fails closed instead of signing with another key
   than the browser subscribed to. */
function envVapid(env) {
  const publicKey = String(env?.PUSH_VAPID_PUBLIC_KEY || "").trim();
  const privateKey = String(env?.PUSH_VAPID_PRIVATE_KEY || "").trim();
  if (!publicKey && !privateKey) return null;
  if (!publicKey || !privateKey) {
    throw new PushError(
      "PUSH_ENV_KEY_INCOMPLETE",
      "Set both PUSH_VAPID_PUBLIC_KEY and PUSH_VAPID_PRIVATE_KEY, or neither.",
      503,
    );
  }
  const publicBytes = fromBase64url(publicKey);
  const privateBytes = fromBase64url(privateKey);
  if (publicBytes.length !== 65 || publicBytes[0] !== 4 || privateBytes.length !== 32) {
    throw new PushError(
      "PUSH_ENV_KEY_INVALID",
      "PUSH_VAPID_PUBLIC_KEY must be a 65-byte P-256 point and PUSH_VAPID_PRIVATE_KEY must be 32 bytes, both base64url.",
      503,
    );
  }
  return {
    vapid_public: base64url(publicBytes),
    vapid_private_enc: null,
    subject: vapidSubject(env),
    source: "env",
  };
}

export async function ensureVapidSettings({ platformStore, env, businessId, now = nowIso() }) {
  const deployment = envVapid(env);
  if (deployment) return deployment;
  const existing = await platformStore.first(
    "SELECT * FROM push_settings WHERE business_id = ? LIMIT 1",
    businessId,
  );
  if (existing?.vapid_public && existing?.vapid_private_enc) return existing;
  if (!encryptionConfigured(env)) {
    throw new PushError(
      "ENCRYPTION_KEY_MISSING",
      "Web Push needs INTEGRATION_ENCRYPTION_KEY before it can create a signing key.",
      503,
    );
  }
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const publicJwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const privateJwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  const rawPublic = concat(
    Uint8Array.from([4]),
    fromBase64url(publicJwk.x),
    fromBase64url(publicJwk.y),
  );
  const vapidPublic = base64url(rawPublic);
  const subject = vapidSubject(env);
  const privateEnc = await sealJson(env, {
    x: privateJwk.x,
    y: privateJwk.y,
    d: privateJwk.d,
    crv: "P-256",
  });
  /* Two isolates can race the first request. The primary key wins by unique
     business_id; the loser re-reads the stored row so both use one key. */
  await platformStore.run(
    `INSERT OR IGNORE INTO push_settings
       (business_id, vapid_public, vapid_private_enc, subject, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    businessId,
    vapidPublic,
    privateEnc,
    subject,
    now,
    now,
  );
  const stored = await platformStore.first(
    "SELECT * FROM push_settings WHERE business_id = ? LIMIT 1",
    businessId,
  );
  if (!stored) throw new PushError("PUSH_KEY_FAILED", "The push signing key could not be stored.", 500);
  return stored;
}

async function vapidPrivateKey(env, sealed) {
  const jwk = await openJson(env, sealed);
  return crypto.subtle.importKey(
    "jwk",
    { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y, d: jwk.d, ext: true },
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
}

async function deploymentVapidPrivateKey(env) {
  const deployment = envVapid(env);
  if (!deployment) throw new PushError("PUSH_ENV_KEY_MISSING", "No deployment VAPID key is set.", 503);
  const publicBytes = fromBase64url(deployment.vapid_public);
  const privateBytes = fromBase64url(String(env.PUSH_VAPID_PRIVATE_KEY));
  return crypto.subtle.importKey(
    "jwk",
    {
      kty: "EC",
      crv: "P-256",
      x: base64url(publicBytes.slice(1, 33)),
      y: base64url(publicBytes.slice(33, 65)),
      d: base64url(privateBytes),
      ext: true,
    },
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
}

async function vapidJwt({ privateKey, audience, subject }) {
  const header = base64url(encoder.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const payload = base64url(
    encoder.encode(
      JSON.stringify({
        aud: audience,
        exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60,
        sub: subject,
      }),
    ),
  );
  const signature = new Uint8Array(
    await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      privateKey,
      encoder.encode(`${header}.${payload}`),
    ),
  );
  return `${header}.${payload}.${base64url(signature)}`;
}

/* ------------------------------------------------------ payload encryption */

/* Exported so the test suite can decrypt the body with the subscription's
   private key. That proves the wire format instead of trusting the sender. */
export async function encryptPushPayload({ p256dh, auth, payload }) {
  const userPublic = fromBase64url(p256dh);
  const authSecret = fromBase64url(auth);
  if (userPublic.length !== 65 || userPublic[0] !== 4) {
    throw new PushError("PUSH_KEY_INVALID", "The browser push key is not a P-256 point.", 400);
  }
  if (authSecret.length !== 16) {
    throw new PushError("PUSH_AUTH_INVALID", "The browser push auth secret is invalid.", 400);
  }
  const userKey = await crypto.subtle.importKey(
    "raw",
    userPublic,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const ephemeral = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  );
  const ephemeralPublic = new Uint8Array(
    await crypto.subtle.exportKey("raw", ephemeral.publicKey),
  );
  const shared = new Uint8Array(
    await crypto.subtle.deriveBits({ name: "ECDH", public: userKey }, ephemeral.privateKey, 256),
  );
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const info = concat(encoder.encode("WebPush: info"), new Uint8Array([0]), userPublic, ephemeralPublic);
  const ikm = await hkdf({ salt: authSecret, ikm: shared, info, length: 32 });
  const cek = await hkdf({
    salt,
    ikm,
    info: concat(encoder.encode("Content-Encoding: aes128gcm"), new Uint8Array([0])),
    length: 16,
  });
  const nonce = await hkdf({
    salt,
    ikm,
    info: concat(encoder.encode("Content-Encoding: nonce"), new Uint8Array([0])),
    length: 12,
  });
  const plaintext = concat(encoder.encode(JSON.stringify(payload)), new Uint8Array([2]));
  const header = concat(salt, uint32(RECORD_SIZE), new Uint8Array([ephemeralPublic.length]), ephemeralPublic);
  const key = await crypto.subtle.importKey("raw", cek, { name: "AES-GCM" }, false, ["encrypt"]);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: nonce, additionalData: header, tagLength: 128 },
      key,
      plaintext,
    ),
  );
  return {
    body: concat(header, ciphertext),
    salt: base64url(salt),
    ephemeralPublic: base64url(ephemeralPublic),
  };
}

/* ------------------------------------------------------------- preferences */

export function normalizeCategories(value) {
  const input = value && typeof value === "object" ? value : {};
  const out = {};
  for (const id of NOTIFICATION_CATEGORY_IDS) {
    out[id] = input[id] === undefined ? NOTIFICATION_CATEGORIES[id].default : Boolean(input[id]);
  }
  return out;
}

export async function getNotificationPreferences({ platformStore, businessId, userId }) {
  const row = await platformStore.first(
    "SELECT * FROM notification_preferences WHERE business_id = ? AND user_id = ? LIMIT 1",
    businessId,
    userId,
  );
  let stored = {};
  try {
    stored = row ? JSON.parse(row.categories_json || "{}") : {};
  } catch {
    stored = {};
  }
  return {
    categories: normalizeCategories(stored),
    updatedAt: row?.updated_at || null,
    available: NOTIFICATION_CATEGORY_IDS.map((id) => ({
      id,
      ...NOTIFICATION_CATEGORIES[id],
    })),
  };
}

export async function saveNotificationPreferences({
  platformStore,
  businessId,
  userId,
  categories,
  now = nowIso(),
}) {
  const normalized = normalizeCategories(categories);
  await platformStore.run(
    `INSERT INTO notification_preferences (business_id, user_id, categories_json, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT (business_id, user_id)
     DO UPDATE SET categories_json = excluded.categories_json, updated_at = excluded.updated_at`,
    businessId,
    userId,
    JSON.stringify(normalized),
    now,
  );
  return getNotificationPreferences({ platformStore, businessId, userId });
}

/* ----------------------------------------------------------- subscriptions */

function isPrivateHost(hostname) {
  const host = String(hostname || "").toLowerCase().replace(/^\[|\]$/g, "");
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "::" ||
    host === "::1" ||
    /* IPv4-mapped IPv6 literal can hide a loopback or private IPv4 address. */
    host.startsWith("::ffff:")
  ) {
    return true;
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    );
  }
  /* Link-local IPv6 and unique-local IPv6, including the URL form `[fd00::1]`. */
  if (/^(fe80|fc|fd)/i.test(host) && host.includes(":")) return true;
  return false;
}

export async function savePushSubscription({
  platformStore,
  businessId,
  userId,
  subscription,
  userAgent = "",
  now = nowIso(),
}) {
  const endpoint = String(subscription?.endpoint || "").trim();
  let parsed;
  try {
    parsed = new URL(endpoint);
  } catch {
    throw new PushError("PUSH_ENDPOINT_INVALID", "The push subscription has no valid endpoint.", 400);
  }
  if (parsed.protocol !== "https:") {
    throw new PushError("PUSH_ENDPOINT_INSECURE", "The push endpoint must use HTTPS.", 400);
  }
  if (endpoint.length > 2048 || isPrivateHost(parsed.hostname)) {
    throw new PushError("PUSH_ENDPOINT_INVALID", "The push endpoint is not a public HTTPS service.", 400);
  }
  const p256dh = String(subscription?.keys?.p256dh || "");
  const auth = String(subscription?.keys?.auth || "");
  let keysValid = false;
  try {
    keysValid = fromBase64url(p256dh).length === 65 && fromBase64url(auth).length === 16;
  } catch {
    keysValid = false;
  }
  if (!keysValid) {
    throw new PushError("PUSH_KEYS_INVALID", "The browser returned an invalid push key.", 400);
  }
  await platformStore.run(
    `INSERT INTO push_subscriptions
       (id, business_id, user_id, endpoint, p256dh, auth, user_agent, status,
        failure_count, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'active', 0, ?, ?)
     ON CONFLICT (endpoint)
     DO UPDATE SET
       business_id = excluded.business_id,
       user_id = excluded.user_id,
       p256dh = excluded.p256dh,
       auth = excluded.auth,
       user_agent = excluded.user_agent,
       status = 'active',
       last_error = NULL,
       updated_at = excluded.updated_at`,
    crypto.randomUUID(),
    businessId,
    userId,
    endpoint,
    p256dh,
    auth,
    String(userAgent || "").slice(0, 240),
    now,
    now,
  );
  return { endpoint, status: "active" };
}

export async function removePushSubscription({ platformStore, businessId, userId, endpoint }) {
  const result = await platformStore.run(
    "DELETE FROM push_subscriptions WHERE business_id = ? AND user_id = ? AND endpoint = ?",
    businessId,
    userId,
    String(endpoint || ""),
  );
  return { removed: Number(result?.meta?.changes || 0) > 0 };
}

async function deliverOne({ env, subscription, payload, vapid }) {
  const encrypted = await encryptPushPayload({
    p256dh: subscription.p256dh,
    auth: subscription.auth,
    payload,
  });
  const privateKey = vapid.source === "env"
    ? await deploymentVapidPrivateKey(env)
    : await vapidPrivateKey(env, vapid.vapid_private_enc);
  const audience = new URL(subscription.endpoint).origin;
  const jwt = await vapidJwt({
    privateKey,
    audience,
    subject: vapid.subject,
  });
  /* A push service that never answers must not hold the workflow request open.
     The caller records the failure and continues; the event stays stored. */
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(subscription.endpoint, {
      method: "POST",
      headers: {
        authorization: `vapid t=${jwt}, k=${vapid.vapid_public}`,
        "content-encoding": "aes128gcm",
        "content-type": "application/octet-stream",
        ttl: String(PUSH_TTL_SECONDS),
        urgency: String(payload.severity || "warning") === "critical" ? "high" : "normal",
        "content-length": String(encrypted.body.length),
      },
      body: encrypted.body,
      redirect: "manual",
      signal: controller.signal,
    });
    await response.text().catch(() => "");
    return { status: response.status, ok: response.ok };
  } finally {
    clearTimeout(timeout);
  }
}

/* Public-safe event row for the notification inbox. */
export function notificationView(row) {
  if (!row) return null;
  return {
    id: row.id,
    category: row.category,
    title: row.title,
    body: row.body,
    url: row.url,
    severity: row.severity,
    status: row.status,
    delivered: Number(row.delivered || 0),
    attempted: Number(row.attempted || 0),
    confirmed: Boolean(row.confirmed_at),
    confirmedAt: row.confirmed_at || null,
    confirmedCount: Number(row.confirmed_count || 0),
    error: row.error || null,
    audience: row.audience || "platform",
    /* Read state is per person. Legacy business-wide read_at was backfilled into
       notification_reads by migration 0030 and must not leak across members. */
    readAt: row.user_read_at || null,
    createdAt: row.created_at,
    sentAt: row.sent_at,
  };
}

/* The service worker calls this after it shows the notification. A receipt is
   accepted only when the event and the device belong to one business and the
   push service accepted the event. A repeated receipt increments the count but
   keeps the first confirmation time. */
export async function confirmNotificationReceipt({
  platformStore,
  eventId,
  endpoint,
  now = nowIso(),
}) {
  const id = String(eventId || "").trim();
  const target = String(endpoint || "").trim();
  if (!/^[0-9a-f-]{36}$/i.test(id) || !target.startsWith("https://")) {
    return { confirmed: false };
  }
  const subscription = await platformStore.first(
    "SELECT business_id FROM push_subscriptions WHERE endpoint = ? LIMIT 1",
    target,
  );
  if (!subscription) return { confirmed: false };
  const event = await platformStore.first(
    "SELECT id, business_id, status FROM notification_events WHERE id = ? LIMIT 1",
    id,
  );
  if (!event || event.business_id !== subscription.business_id) return { confirmed: false };
  /* `pending` is accepted: the device can only know the event id from the push
     that was just sent, and the row may not be marked `sent` yet. */
  if (!["pending", "sent", "partial"].includes(event.status)) return { confirmed: false };
  await platformStore.run(
    `UPDATE notification_events
        SET confirmed_at = COALESCE(confirmed_at, ?), confirmed_count = confirmed_count + 1
      WHERE id = ? AND business_id = ?`,
    now,
    id,
    event.business_id,
  );
  return { confirmed: true, confirmedAt: now };
}

function cleanPreview(value, max) {
  return String(value || "")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/* Resolve the platform owner's own desk. Platform events live there, never in a
   customer business, so a customer inbox cannot contain an owner decision. */
export async function platformOwnerBusinessId(platformStore) {
  const row = await platformStore.first(
    `SELECT m.business_id
       FROM business_memberships m
       JOIN users u ON u.id = m.user_id
      WHERE u.platform_role = 'platform_owner'
        AND u.status = 'active'
        AND m.status = 'active'
        AND m.role = 'owner'
      ORDER BY m.created_at ASC
      LIMIT 1`,
  );
  return row?.business_id || null;
}

export async function notify({
  platformStore,
  env,
  businessId,
  category,
  dedupeKey,
  title,
  body,
  url = "/os/#automations",
  severity = "warning",
  force = false,
  audience = "business",
  userId = null,
}) {
  if (!NOTIFICATION_CATEGORIES[category]) {
    throw new PushError("NOTIFICATION_CATEGORY_UNKNOWN", "Unknown notification category.", 400);
  }
  const scope = normalizeAudience(audience);
  const recipient = userId ? String(userId) : null;
  const now = nowIso();
  const id = crypto.randomUUID();
  const storedDedupe = `${scope}:${recipient || "*"}:${String(dedupeKey || `${category}:${now}`)}`.slice(0, 240);
  const inserted = await platformStore.run(
    `INSERT OR IGNORE INTO notification_events
       (id, business_id, audience, user_id, category, dedupe_key, title, body, url, severity, status,
        delivered, attempted, confirmed_count, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, 0, 0, ?)`,
    id,
    businessId,
    scope,
    recipient,
    category,
    storedDedupe,
    cleanPreview(title || "Avenoris", 120),
    cleanPreview(body || "", 500),
    String(url || "/os/#automations").slice(0, 300),
    ["info", "warning", "critical"].includes(severity) ? severity : "warning",
    now,
  );
  if (Number(inserted?.meta?.changes || 0) === 0) {
    return { duplicate: true, delivered: 0, attempted: 0, event: null };
  }
  const subscriptions = await platformStore.all(
    `SELECT s.*, u.platform_role
       FROM push_subscriptions s
       JOIN users u ON u.id = s.user_id
       JOIN business_memberships m
         ON m.user_id = s.user_id AND m.business_id = s.business_id AND m.status = 'active'
      WHERE s.business_id = ? AND s.status = 'active'
        AND (
          (? = 'platform' AND u.platform_role = 'platform_owner')
          OR (? = 'customer' AND u.platform_role = 'user')
          OR (? = 'business')
        )
        AND (? IS NULL OR s.user_id = ?)`,
    businessId,
    scope,
    scope,
    scope,
    recipient,
    recipient,
  );
  const preferences = new Map();
  for (const subscription of subscriptions) {
    if (!preferences.has(subscription.user_id)) {
      const row = await platformStore.first(
        "SELECT categories_json FROM notification_preferences WHERE business_id = ? AND user_id = ? LIMIT 1",
        businessId,
        subscription.user_id,
      );
      let stored = {};
      try {
        stored = row ? JSON.parse(row.categories_json || "{}") : {};
      } catch {
        stored = {};
      }
      preferences.set(subscription.user_id, normalizeCategories(stored));
    }
  }
  const allowed = force
    ? subscriptions
    : subscriptions.filter(
        (subscription) => preferences.get(subscription.user_id)?.[category] === true,
      );
  const readBack = () =>
    platformStore
      .first("SELECT * FROM notification_events WHERE id = ? LIMIT 1", id)
      .then(notificationView);
  if (!subscriptions.length) {
    await platformStore.run(
      "UPDATE notification_events SET status = 'no_subscription', error = ? WHERE id = ?",
      "No active push subscription for this recipient. Open Avenoris notification settings and enable this device.",
      id,
    );
    return { duplicate: false, delivered: 0, attempted: 0, event: await readBack() };
  }
  if (!allowed.length) {
    await platformStore.run(
      "UPDATE notification_events SET status = 'suppressed', error = ? WHERE id = ?",
      "This category is switched off for every subscribed device.",
      id,
    );
    return { duplicate: false, delivered: 0, attempted: 0, event: await readBack() };
  }
  let vapid;
  try {
    vapid = await ensureVapidSettings({ platformStore, env, businessId, now });
  } catch (error) {
    await platformStore.run(
      "UPDATE notification_events SET status = 'failed', error = ? WHERE id = ?",
      String(error?.message || "Push signing is not configured.").slice(0, 400),
      id,
    );
    return { duplicate: false, delivered: 0, attempted: 0, event: await readBack() };
  }
  const payload = {
    title: cleanPreview(title || "Avenoris", 120),
    body: cleanPreview(body || "", 400),
    url: String(url || "/os/#automations"),
    category,
    audience: scope,
    severity,
    tag: String(dedupeKey || id).slice(0, 120),
    eventId: id,
    at: now,
  };
  let delivered = 0;
  let attempted = 0;
  const failures = [];
  for (const subscription of allowed) {
    attempted += 1;
    try {
      const result = await deliverOne({ env, subscription, payload, vapid });
      if (result.ok) {
        delivered += 1;
        await platformStore.run(
          `UPDATE push_subscriptions
              SET last_success_at = ?, failure_count = 0, last_error = NULL, updated_at = ?
            WHERE id = ?`,
          now,
          now,
          subscription.id,
        );
      } else if (result.status === 404 || result.status === 410) {
        await platformStore.run(
          `UPDATE push_subscriptions
              SET status = 'expired', last_failure_at = ?, last_error = ?, updated_at = ?
            WHERE id = ?`,
          now,
          `The push service returned HTTP ${result.status}. Subscribe this device again.`,
          now,
          subscription.id,
        );
        failures.push(`HTTP ${result.status} (subscription expired)`);
      } else {
        await platformStore.run(
          `UPDATE push_subscriptions
              SET failure_count = failure_count + 1, last_failure_at = ?, last_error = ?, updated_at = ?
            WHERE id = ?`,
          now,
          `HTTP ${result.status}`,
          now,
          subscription.id,
        );
        failures.push(`HTTP ${result.status}`);
      }
    } catch (error) {
      const message = String(error?.message || "Push delivery failed.").slice(0, 240);
      failures.push(message);
      await platformStore.run(
        `UPDATE push_subscriptions
            SET failure_count = failure_count + 1, last_failure_at = ?, last_error = ?, updated_at = ?
          WHERE id = ?`,
        now,
        message,
        now,
        subscription.id,
      );
    }
  }
  let status = "failed";
  if (delivered > 0) status = delivered === attempted ? "sent" : "partial";
  await platformStore.run(
    `UPDATE notification_events
        SET status = ?, delivered = ?, attempted = ?, error = ?, sent_at = ?
      WHERE id = ?`,
    status,
    delivered,
    attempted,
    failures.length ? failures.join("; ").slice(0, 400) : null,
    delivered ? now : null,
    id,
  );
  return { duplicate: false, delivered, attempted, event: await readBack() };
}

/* Platform-owner notification. It is stored in the owner's own desk, not in the
   customer tenant, so it can never appear in a customer inbox or push. */
export async function notifyPlatform({
  platformStore,
  env,
  category,
  dedupeKey,
  title,
  body,
  url = "/os/#platform",
  severity = "warning",
  force = false,
  sourceBusinessId = "",
}) {
  const businessId = await platformOwnerBusinessId(platformStore);
  if (!businessId) return { skipped: true, reason: "NO_PLATFORM_OWNER", delivered: 0, attempted: 0 };
  return notify({
    platformStore,
    env,
    businessId,
    category,
    dedupeKey: sourceBusinessId ? `${sourceBusinessId}:${dedupeKey}` : dedupeKey,
    title,
    body,
    url,
    severity,
    force,
    audience: "platform",
  });
}

export async function pushOverview({
  platformStore,
  env,
  businessId,
  userId,
  platformRole = "user",
  publicOrigin = "",
}) {
  let configured = false;
  let vapidPublic = null;
  let keyError = null;
  try {
    const vapid = await ensureVapidSettings({ platformStore, env, businessId });
    configured = true;
    vapidPublic = vapid.vapid_public;
  } catch (error) {
    keyError = error?.message || "Push is not configured.";
  }
  const visibility = audienceClause(platformRole);
  const [subscriptions, events, preferences, scheduler, unreadRow] = await Promise.all([
    platformStore.all(
      `SELECT id, endpoint, user_agent, status, last_success_at, last_failure_at, last_error, created_at
         FROM push_subscriptions
        WHERE business_id = ? AND user_id = ?
        ORDER BY created_at DESC`,
      businessId,
      userId,
    ),
    platformStore.all(
      `SELECT e.*, r.read_at AS user_read_at
         FROM notification_events e
         LEFT JOIN notification_reads r
           ON r.notification_id = e.id AND r.user_id = ?
        WHERE e.business_id = ?
          AND ${visibility}
          AND (e.user_id IS NULL OR e.user_id = ?)
        ORDER BY e.created_at DESC LIMIT 25`,
      userId,
      businessId,
      userId,
    ),
    getNotificationPreferences({ platformStore, businessId, userId }),
    platformStore.first(
      "SELECT * FROM automation_scheduler WHERE business_id = ? LIMIT 1",
      businessId,
    ),
    unreadCount(platformStore, { businessId, userId, platformRole }),
  ]);
  return {
    ok: true,
    configured,
    keyError,
    vapidPublic,
    supported: Boolean(configured && vapidPublic),
    subscriptions: subscriptions.map((row) => ({
      id: row.id,
      endpointHost: (() => {
        try {
          return new URL(row.endpoint).host;
        } catch {
          return "unknown";
        }
      })(),
      device: row.user_agent,
      status: row.status,
      lastSuccessAt: row.last_success_at,
      lastFailureAt: row.last_failure_at,
      error: row.last_error,
      createdAt: row.created_at,
    })),
    preferences: preferences.categories,
    categories:
      platformRole === "platform_owner"
        ? preferences.available
        : preferences.available.filter((category) => !PLATFORM_ONLY_CATEGORY_IDS.includes(category.id)),
    events: events.map(notificationView),
    unread: Number(unreadRow?.count || unreadRow || 0),
    scheduler: scheduler
      ? {
          tokenIssuedAt: scheduler.token_issued_at,
          tokenHint: scheduler.token_hint,
          lastTickAt: scheduler.last_tick_at,
          lastTickSource: scheduler.last_tick_source || null,
          tickCount: Number(scheduler.tick_count || 0),
          lastError: scheduler.last_error,
          tickUrl: `${String(publicOrigin || "").replace(/\/+$/, "")}/api/automations/tick`,
        }
      : {
          tokenIssuedAt: null,
          tokenHint: null,
          lastTickAt: null,
          lastTickSource: null,
          tickCount: 0,
          lastError: null,
          tickUrl: `${String(publicOrigin || "").replace(/\/+$/, "")}/api/automations/tick`,
        },
  };
}

async function unreadCount(platformStore, { businessId, userId, platformRole }) {
  const row = await platformStore.first(
    `SELECT COUNT(*) AS count
       FROM notification_events e
       LEFT JOIN notification_reads r
         ON r.notification_id = e.id AND r.user_id = ?
      WHERE e.business_id = ?
        AND ${audienceClause(platformRole)}
        AND (e.user_id IS NULL OR e.user_id = ?)
        AND r.notification_id IS NULL`,
    userId,
    businessId,
    userId,
  );
  return Number(row?.count || 0);
}

export async function markNotificationRead({
  platformStore,
  businessId,
  userId,
  platformRole = "user",
  notificationId,
  now = nowIso(),
}) {
  const visible = await platformStore.first(
    `SELECT e.id
       FROM notification_events e
      WHERE e.id = ? AND e.business_id = ?
        AND ${audienceClause(platformRole)}
        AND (e.user_id IS NULL OR e.user_id = ?)
      LIMIT 1`,
    notificationId,
    businessId,
    userId,
  );
  if (!visible) {
    throw new PushError("NOTIFICATION_NOT_FOUND", "Notification not found.", 404);
  }
  await platformStore.run(
    `INSERT INTO notification_reads (notification_id, business_id, user_id, read_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT (notification_id, user_id)
     DO UPDATE SET read_at = notification_reads.read_at`,
    notificationId,
    businessId,
    userId,
    now,
  );
  return {
    ok: true,
    unread: await unreadCount(platformStore, { businessId, userId, platformRole }),
  };
}

export async function markAllNotificationsRead({
  platformStore,
  businessId,
  userId,
  platformRole = "user",
  now = nowIso(),
}) {
  const result = await platformStore.run(
    `INSERT OR IGNORE INTO notification_reads (notification_id, business_id, user_id, read_at)
     SELECT e.id, e.business_id, ?, ?
       FROM notification_events e
       LEFT JOIN notification_reads r
         ON r.notification_id = e.id AND r.user_id = ?
      WHERE e.business_id = ?
        AND ${audienceClause(platformRole)}
        AND (e.user_id IS NULL OR e.user_id = ?)
        AND r.notification_id IS NULL`,
    userId,
    now,
    userId,
    businessId,
    userId,
  );
  return {
    ok: true,
    marked: Number(result?.meta?.changes || 0),
    unread: await unreadCount(platformStore, { businessId, userId, platformRole }),
  };
}

export const pushInternals = Object.freeze({
  base64url,
  fromBase64url,
  sha256Hex,
  timingSafeEqual,
  hkdf,
});
