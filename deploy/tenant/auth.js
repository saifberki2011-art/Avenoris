/* Server-side account/session primitives. No browser code may import this file. */

import { pbkdf2 } from "@noble/hashes/pbkdf2.js";
import { sha256 as nobleSha256 } from "@noble/hashes/sha2.js";

export const SESSION_COOKIE = "__Host-avenoris_session";
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
const PASSWORD_ITERATIONS = 210_000;
const PASSWORD_KEY_BITS = 256;
// Cloudflare Workers rejects native PBKDF2 above this count. Keeping the
// application at 210k means the native call fails there, so a JS fallback is
// required. The hash format and iteration count stay unchanged, which keeps
// every existing password verifiable.
const NATIVE_PBKDF2_MAX_ITERATIONS = 100_000;

const encoder = new TextEncoder();

async function derivePasswordBits(password, salt, iterations, bitLength) {
  try {
    const key = await crypto.subtle.importKey(
      "raw",
      encoder.encode(password),
      "PBKDF2",
      false,
      ["deriveBits"],
    );
    return new Uint8Array(
      await crypto.subtle.deriveBits(
        { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
        key,
        bitLength,
      ),
    );
  } catch (error) {
    const message = String(error?.message ?? "");
    const isIterationCap =
      error?.name === "NotSupportedError" || /iteration counts above/i.test(message);
    if (iterations <= NATIVE_PBKDF2_MAX_ITERATIONS || !isIterationCap) throw error;
    return pbkdf2(nobleSha256, encoder.encode(password), salt, {
      c: iterations,
      dkLen: bitLength / 8,
    });
  }
}

export class TenantError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = "TenantError";
    this.code = code;
    this.status = status;
  }
}

function base64url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64url(value) {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((value.length + 3) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

export function randomToken(bytes = 32) {
  const buffer = new Uint8Array(bytes);
  crypto.getRandomValues(buffer);
  return base64url(buffer);
}

export async function sha256(value) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return base64url(new Uint8Array(digest));
}

export async function hashPassword(password) {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const bits = await derivePasswordBits(
    password,
    salt,
    PASSWORD_ITERATIONS,
    PASSWORD_KEY_BITS,
  );
  return `pbkdf2$${PASSWORD_ITERATIONS}$${base64url(salt)}$${base64url(bits)}`;
}

export async function verifyPassword(password, encoded) {
  const parts = String(encoded || "").split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2") return false;
  const iterations = Number(parts[1]);
  if (!Number.isSafeInteger(iterations) || iterations < 100_000 || iterations > 1_000_000) {
    return false;
  }
  try {
    const salt = fromBase64url(parts[2]);
    const expected = fromBase64url(parts[3]);
    const bits = await derivePasswordBits(
      password,
      salt,
      iterations,
      expected.length * 8,
    );
    let difference = bits.length ^ expected.length;
    const length = Math.max(bits.length, expected.length);
    for (let index = 0; index < length; index += 1) {
      difference |= (bits[index] ?? 0) ^ (expected[index] ?? 0);
    }
    return difference === 0;
  } catch {
    return false;
  }
}

export function parseCookies(header) {
  const cookies = new Map();
  for (const part of String(header || "").split(";")) {
    const separator = part.indexOf("=");
    if (separator < 1) continue;
    const name = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (name) cookies.set(name, value);
  }
  return cookies;
}

export function sessionTokenFromRequest(request) {
  return parseCookies(request.headers.get("cookie")).get(SESSION_COOKIE) ?? "";
}

export function sessionCookie(token) {
  return `${SESSION_COOKIE}=${token}; Max-Age=${SESSION_TTL_SECONDS}; Path=/; HttpOnly; Secure; SameSite=Lax`;
}

export function clearSessionCookie() {
  return `${SESSION_COOKIE}=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax`;
}

export function normalizeEmail(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

export function validateEmail(email) {
  if (!email || email.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

export function validatePassword(password) {
  return typeof password === "string" && password.length >= 12 && password.length <= 128;
}

export function validateDisplayName(value) {
  if (typeof value !== "string") return "";
  const name = value.trim().replace(/\s+/g, " ");
  return name.length >= 2 && name.length <= 80 ? name : "";
}

export function validateBusinessName(value) {
  if (typeof value !== "string") return "";
  const name = value.trim().replace(/\s+/g, " ");
  return name.length >= 2 && name.length <= 100 ? name : "";
}

export const INVITATION_TTL_SECONDS = 7 * 24 * 60 * 60;

export function validateAutomationGoal(value) {
  if (typeof value !== "string") return "";
  const goal = value.trim().replace(/\s+/g, " ");
  return goal.length >= 10 && goal.length <= 1200 ? goal : "";
}

export function validateNotes(value) {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string") return "";
  const notes = value.trim();
  return notes.length <= 1200 ? notes : "";
}

export const INDUSTRIES = Object.freeze([
  "Barbershops & Salons",
  "Healthcare",
  "Construction",
  "Real Estate",
  "E-commerce",
  "Logistics",
  "Professional Services",
  "Other",
]);

export function normalizeIndustry(value) {
  return INDUSTRIES.includes(value) ? value : "";
}

export function slugify(value) {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

export function requireJson(request) {
  const type = request.headers.get("content-type") ?? "";
  if (!type.toLowerCase().includes("application/json")) {
    throw new TenantError("UNSUPPORTED_MEDIA_TYPE", "Use Content-Type: application/json.", 415);
  }
}

export async function readJson(request, maxBytes = 16 * 1024) {
  requireJson(request);
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > maxBytes) {
    throw new TenantError("REQUEST_TOO_LARGE", "The request body is too large.", 413);
  }
  const text = await request.text();
  if (encoder.encode(text).byteLength > maxBytes) {
    throw new TenantError("REQUEST_TOO_LARGE", "The request body is too large.", 413);
  }
  try {
    const value = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
    return value;
  } catch {
    throw new TenantError("INVALID_JSON", "The request body is not valid JSON.", 400);
  }
}

export function invitationExpiry() {
  return new Date(Date.now() + INVITATION_TTL_SECONDS * 1000).toISOString();
}

const CORS_METHODS = "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS";
const CORS_HEADERS = "content-type, x-csrf-token";

function normalizeOrigin(value) {
  const text = String(value || "").trim().replace(/\/+$/, "");
  if (!text) return "";
  try {
    const url = new URL(text);
    const loopback =
      url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "[::1]";
    if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) return "";
    return url.origin;
  } catch {
    return "";
  }
}

/* Exact-origin allowlist for browser panels that are served from another
   origin than the API. Never a wildcard: the session cookie travels with
   credentials. APP_ORIGIN is always allowed, plus an explicit comma-separated
   CORS_ALLOWED_ORIGINS list. Nothing else is trusted. */
export function allowedOrigins(request, env) {
  const origins = new Set();
  const app = normalizeOrigin(env?.APP_ORIGIN);
  if (app) {
    origins.add(app);
  } else {
    /* Keep the old fallback only when APP_ORIGIN is unset. Once APP_ORIGIN is
       set, no other host that happens to reach the Worker is trusted. */
    try {
      origins.add(new URL(request.url).origin);
    } catch {
      /* A malformed request URL grants nothing. */
    }
  }
  for (const entry of String(env?.CORS_ALLOWED_ORIGINS || "").split(",")) {
    const origin = normalizeOrigin(entry);
    if (origin) origins.add(origin);
  }
  return origins;
}

/* The grant for one request, or null. Exact origin only: the session cookie is
   sent with credentials, so a wildcard is never acceptable. */
export function corsHeaders(request, env) {
  const origin = request.headers.get("origin");
  if (!origin || origin === "null") return null;
  if (!allowedOrigins(request, env).has(origin)) return null;
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-credentials": "true",
    vary: "origin",
  };
}

/* The browser asks permission before it sends a JSON POST. An unauthenticated
   answer here makes the browser abort the real request, which the panel shows
   as "Failed to fetch". A preflight never needs a session or a database. */
export function corsPreflight(request, env) {
  const origin = request.headers.get("origin");
  if (!origin) {
    return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
  }
  const grant = corsHeaders(request, env);
  if (!grant) {
    return json(
      {
        ok: false,
        error: { code: "ORIGIN_REJECTED", message: "This origin is not allowed to call the Avenoris API." },
      },
      403,
      { vary: "origin" },
    );
  }
  return new Response(null, {
    status: 204,
    headers: {
      ...grant,
      "access-control-allow-methods": CORS_METHODS,
      "access-control-allow-headers": CORS_HEADERS,
      "access-control-max-age": "600",
      "cache-control": "no-store",
    },
  });
}

export function withCors(request, env, response) {
  if (!response) return response;
  const grant = corsHeaders(request, env);
  if (!grant) return response;
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(grant)) headers.set(key, value);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function requireSameOrigin(request, env) {
  if (request.method === "GET" || request.method === "HEAD") return;
  const origin = request.headers.get("origin");
  if (!origin || !allowedOrigins(request, env).has(origin)) {
    throw new TenantError("ORIGIN_REJECTED", "This request must come from the Avenoris app.", 403);
  }
}

export function requireCsrf(request, session) {
  const token = request.headers.get("x-csrf-token") ?? "";
  if (!token || !session?.csrf_token) {
    throw new TenantError("CSRF_REQUIRED", "A CSRF token is required for this action.", 403);
  }
  const a = encoder.encode(token);
  const b = encoder.encode(session.csrf_token);
  let difference = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    difference |= (a[index] ?? 0) ^ (b[index] ?? 0);
  }
  if (difference !== 0) {
    throw new TenantError("CSRF_REJECTED", "The CSRF token is invalid.", 403);
  }
}

export function json(payload, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      ...extraHeaders,
    },
  });
}

export function errorResponse(error) {
  if (error instanceof TenantError) {
    return json(
      { ok: false, error: { code: error.code, message: error.message } },
      error.status,
    );
  }
  return json(
    {
      ok: false,
      error: {
        code: "DATABASE_ERROR",
        message: "The account service could not complete the request.",
      },
    },
    500,
  );
}

export function permissionsForRole(role) {
  return role === "owner"
    ? [
        "overview.read",
        "agents.read",
        "agents.manage",
        "tasks.read",
        "workflows.read",
        "memory.read",
        "memory.write",
        "activity.read",
        "team.manage",
        "settings.manage",
        "usage.read",
        "ai.execute",
      ]
    : [
        "overview.read",
        "agents.read",
        "tasks.read",
        "workflows.read",
        "memory.read",
        "activity.read",
        "usage.read",
      ];
}

export function assertOwner(membership) {
  if (!membership || membership.role !== "owner" || membership.status !== "active") {
    throw new TenantError("FORBIDDEN", "Business owner access is required.", 403);
  }
}

export function assertPlatformOwner(user) {
  const role = user?.platform_role ?? user?.platformRole;
  const status = user?.status ?? "active";
  if (!user || role !== "platform_owner" || status !== "active") {
    throw new TenantError("FORBIDDEN", "Platform owner access is required.", 403);
  }
}
