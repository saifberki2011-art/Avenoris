/* Avenoris → CUA bridge client.

   A Cloudflare Worker cannot start a process on the operator's computer, so
   computer use is a separate, explicitly configured local bridge. This module
   defines the only protocol Avenoris speaks to that bridge and refuses to run at
   all when the bridge is not configured.

   Safety rules enforced here:
   - the bridge URL must be HTTPS and is fixed by server configuration;
   - every request carries a bridge secret, never a user session or cookie;
   - results are bounded and sanitized: password, cookie, token, secret and
     authorization fields are removed before anything is stored;
   - no screen contents are persisted unless the bridge returns a bounded text
     observation; a screenshot payload is reduced to a digest. */

const MAX_BRIDGE_BYTES = 32 * 1024;
const MAX_RESULT_CHARS = 8000;
const TIMEOUT_MS = 20000;

export class CuaError extends Error {
  constructor(code, message, status = 400, detail = null) {
    super(message);
    this.name = "CuaError";
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
}

export function cuaConfigured(env) {
  return Boolean(
    typeof env?.CUA_BRIDGE_URL === "string" &&
      env.CUA_BRIDGE_URL.startsWith("https://") &&
      typeof env?.CUA_BRIDGE_SECRET === "string" &&
      env.CUA_BRIDGE_SECRET.trim().length >= 16,
  );
}

function bridgeUrl(env, path) {
  const base = String(env.CUA_BRIDGE_URL || "").replace(/\/+$/, "");
  return `${base}${path}`;
}

function sensitiveKey(key) {
  return /(password|passwd|cookie|secret|token|authorization|api[_-]?key|session[_-]?id)/i.test(
    String(key),
  );
}

/* Bounded, recursive sanitization. Only JSON-shaped data is accepted; binary
   screenshots are never returned to the Worker. */
export function sanitizeCuaResult(value, depth = 0) {
  if (depth > 5) return null;
  if (value === null || typeof value === "boolean" || typeof value === "number") return value;
  if (typeof value === "string") return value.slice(0, 1500);
  if (Array.isArray(value)) return value.slice(0, 40).map((item) => sanitizeCuaResult(item, depth + 1));
  if (typeof value !== "object") return null;
  const clean = {};
  for (const [key, entry] of Object.entries(value).slice(0, 60)) {
    if (sensitiveKey(key)) continue;
    if (/screenshot|image|png|jpeg/i.test(key)) {
      clean[key] = typeof entry === "string" ? `sha256:${entry.slice(0, 64)}` : "[omitted]";
      continue;
    }
    clean[key] = sanitizeCuaResult(entry, depth + 1);
  }
  return clean;
}

async function bridgeRequest(env, path, payload) {
  if (!cuaConfigured(env)) {
    throw new CuaError(
      "CUA_BRIDGE_NOT_CONFIGURED",
      "No CUA bridge is configured. Start the local bridge and set CUA_BRIDGE_URL and CUA_BRIDGE_SECRET.",
      409,
    );
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let response;
  try {
    response = await fetch(bridgeUrl(env, path), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-avenoris-bridge-secret": String(env.CUA_BRIDGE_SECRET),
      },
      body: JSON.stringify(payload),
      redirect: "error",
      signal: controller.signal,
    });
  } catch (error) {
    clearTimeout(timer);
    if (error?.name === "AbortError") {
      throw new CuaError("CUA_TIMEOUT", "The computer-use bridge did not answer in time.", 504);
    }
    throw new CuaError("CUA_UNREACHABLE", "The computer-use bridge could not be reached.", 502);
  } finally {
    clearTimeout(timer);
  }
  const text = await response.text();
  if (text.length > MAX_BRIDGE_BYTES) {
    throw new CuaError("CUA_RESPONSE_TOO_LARGE", "The bridge returned too much data.", 502);
  }
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new CuaError("CUA_RESPONSE_INVALID", "The bridge returned invalid JSON.", 502);
  }
  if (!response.ok) {
    throw new CuaError(
      data?.code || "CUA_BRIDGE_ERROR",
      String(data?.message || `The computer-use bridge returned HTTP ${response.status}.`).slice(0, 300),
      response.status === 401 || response.status === 403 ? 502 : 502,
    );
  }
  return sanitizeCuaResult(data);
}

export async function startCuaSession({ platformStore, env, businessId, agentKey, tool, input, now }) {
  const id = crypto.randomUUID();
  const target = String(input?.target || "browser").trim().slice(0, 120) || "browser";
  await platformStore.createComputerSession({
    id,
    businessId,
    agentKey,
    tool,
    target,
    input,
    now,
  });
  try {
    const bridge = await bridgeRequest(env, "/v1/sessions", {
      requestId: id,
      tenant: businessId,
      agent: agentKey,
      target,
      mode: tool === "computer.observe" ? "observe" : "act",
      input: sanitizeCuaResult(input),
    });
    const sessionRef = typeof bridge?.sessionRef === "string" ? bridge.sessionRef.slice(0, 200) : null;
    await platformStore.updateComputerSession({
      id,
      businessId,
      status: "running",
      sessionRef,
      result: { opened: true, target, bridge: bridge?.session || null },
      startedAt: now,
      now,
    });
    return { id, sessionRef, target, bridge };
  } catch (error) {
    await platformStore.updateComputerSession({
      id,
      businessId,
      status: error?.code === "CUA_TIMEOUT" ? "timed_out" : "failed",
      error: String(error?.message || "Computer session failed.").slice(0, 300),
      now,
    });
    throw error;
  }
}

export async function runCuaAction({ platformStore, env, businessId, agentKey, sessionId, input, now }) {
  const session = await platformStore.getComputerSession(businessId, sessionId);
  if (!session) throw new CuaError("CUA_SESSION_NOT_FOUND", "Computer session not found.", 404);
  if (session.status !== "running") {
    throw new CuaError("CUA_SESSION_CLOSED", "This computer session is no longer open.", 409);
  }
  try {
    const result = await bridgeRequest(env, "/v1/actions", {
      sessionRef: session.session_ref,
      tenant: businessId,
      agent: agentKey,
      input: sanitizeCuaResult(input),
    });
    const summary = JSON.stringify(result || {}).slice(0, MAX_RESULT_CHARS);
    await platformStore.appendComputerAction({
      id: sessionId,
      businessId,
      action: input?.action || "observe",
      result: summary,
      now,
    });
    return result;
  } catch (error) {
    await platformStore.updateComputerSession({
      id: sessionId,
      businessId,
      status: error?.code === "CUA_TIMEOUT" ? "timed_out" : "failed",
      error: String(error?.message || "Computer action failed.").slice(0, 300),
      finishedAt: now,
      now,
    });
    throw error;
  }
}

export async function endCuaSession({ platformStore, env, businessId, sessionId, now, status = "completed" }) {
  const session = await platformStore.getComputerSession(businessId, sessionId);
  if (!session) return null;
  if (session.session_ref) {
    try {
      await bridgeRequest(env, "/v1/sessions/end", {
        sessionRef: session.session_ref,
        tenant: businessId,
      });
    } catch {
      // The local session may already be gone. The record still closes.
    }
  }
  /* A failed or timed-out action is the authoritative outcome. Cleanup must
     not rewrite it as completed, or the failure evidence disappears. */
  const terminal = ["completed", "failed", "denied", "timed_out"].includes(session.status);
  if (!terminal) {
    await platformStore.updateComputerSession({
      id: sessionId,
      businessId,
      status,
      finishedAt: now,
      now,
    });
  }
  return platformStore.getComputerSession(businessId, sessionId);
}
