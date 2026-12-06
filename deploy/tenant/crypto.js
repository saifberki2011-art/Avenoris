/* Server-side secret box for tenant integration credentials.

   Tokens, API keys and webhook secrets are stored encrypted at rest. The master
   key never lives in the repository or the database: it comes from the Worker
   secret INTEGRATION_ENCRYPTION_KEY (32 random bytes, base64 or hex) or from a
   passphrase that is hashed once with SHA-256.

   This protects against a leaked database dump, not against a compromised
   Worker runtime. That boundary is documented in docs/SECURITY-REVIEW.md. */

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const VERSION = "v1";

export class SecretBoxError extends Error {
  constructor(code, message, status = 503) {
    super(message);
    this.name = "SecretBoxError";
    this.code = code;
    this.status = status;
  }
}

function base64encode(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64decode(value) {
  const binary = atob(value);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function looksHex(value) {
  return /^[0-9a-f]{64}$/i.test(value.trim());
}

function hexToBytes(value) {
  const bytes = new Uint8Array(value.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(value.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

export function readKeyMaterial(env) {
  const raw =
    typeof env?.INTEGRATION_ENCRYPTION_KEY === "string"
      ? env.INTEGRATION_ENCRYPTION_KEY.trim()
      : "";
  return raw;
}

export function encryptionConfigured(env) {
  return Boolean(readKeyMaterial(env));
}

async function importKey(env) {
  const raw = readKeyMaterial(env);
  if (!raw) {
    throw new SecretBoxError(
      "ENCRYPTION_KEY_MISSING",
      "Integration credential encryption is not configured. Add INTEGRATION_ENCRYPTION_KEY on the server.",
      503,
    );
  }
  let bytes;
  if (looksHex(raw)) {
    bytes = hexToBytes(raw);
  } else {
    try {
      const decoded = base64decode(raw.replace(/-/g, "+").replace(/_/g, "/"));
      bytes = decoded.length === 32 ? decoded : await digest(raw);
    } catch {
      bytes = await digest(raw);
    }
  }
  if (bytes.length !== 32) bytes = (await digest(raw)).slice(0, 32);
  return crypto.subtle.importKey("raw", bytes, { name: "AES-GCM" }, false, [
    "encrypt",
    "decrypt",
  ]);
}

async function digest(value) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
}

export async function sealSecret(env, value) {
  if (value === undefined || value === null) {
    throw new SecretBoxError("SECRET_REQUIRED", "A secret value is required.", 400);
  }
  const key = await importKey(env);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const plaintext = encoder.encode(
    typeof value === "string" ? value : JSON.stringify(value),
  );
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plaintext),
  );
  return `${VERSION}:${base64encode(iv)}:${base64encode(ciphertext)}`;
}

export async function openSecret(env, payload) {
  if (typeof payload !== "string" || !payload.startsWith(`${VERSION}:`)) {
    throw new SecretBoxError(
      "SECRET_UNREADABLE",
      "The stored credential is not in a readable format.",
      409,
    );
  }
  const [, ivPart, cipherPart] = payload.split(":");
  if (!ivPart || !cipherPart) {
    throw new SecretBoxError("SECRET_UNREADABLE", "The stored credential is incomplete.", 409);
  }
  try {
    const key = await importKey(env);
    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: base64decode(ivPart) },
      key,
      base64decode(cipherPart),
    );
    return decoder.decode(plaintext);
  } catch (error) {
    if (error instanceof SecretBoxError) throw error;
    throw new SecretBoxError(
      "SECRET_DECRYPT_FAILED",
      "The stored credential could not be decrypted with the current server key.",
      409,
    );
  }
}

export async function sealJson(env, value) {
  return sealSecret(env, JSON.stringify(value));
}

export async function openJson(env, payload) {
  const raw = await openSecret(env, payload);
  try {
    return JSON.parse(raw);
  } catch {
    throw new SecretBoxError("SECRET_INVALID_JSON", "The stored credential is corrupt.", 409);
  }
}

/* Stable, non-reversible fingerprint so an operator can compare keys without
   ever reading them back. */
export async function keyFingerprint(env) {
  const raw = readKeyMaterial(env);
  if (!raw) return null;
  const bytes = await crypto.subtle.digest("SHA-256", encoder.encode(`avenoris:${raw}`));
  return base64encode(new Uint8Array(bytes).slice(0, 8));
}
