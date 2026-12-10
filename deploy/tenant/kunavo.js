/* Kunavo wallet and usage for the signed-in owner.

   The balance and usage endpoints are free and read-only. They use the same
   Kunavo API key as the Claude runtime, so one key's data can never read
   another key's data. A failure returns an honest "unavailable"; the dashboard
   never invents a balance. The key is never returned or logged. */

const DEFAULT_BASE = "https://api.kunavo.com";
const TTL_MS = 60_000;
let cache = { key: "", at: 0, value: null };

function baseUrl(env) {
  const raw = typeof env?.KUNAVO_API_BASE === "string" ? env.KUNAVO_API_BASE.trim() : "";
  const value = raw || DEFAULT_BASE;
  return /^https:\/\/[^\s]+$/i.test(value) ? value.replace(/\/+$/, "") : DEFAULT_BASE;
}

function number(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function utcDay(offsetDays = 0) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}

function monthStart() {
  const date = new Date();
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1))
    .toISOString()
    .slice(0, 10);
}

async function readJson(response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

async function fetchSide(url, key, signal) {
  const response = await fetch(url, {
    headers: { authorization: `Bearer ${key}`, accept: "application/json" },
    signal,
  });
  const payload = await readJson(response);
  return { ok: response.ok, status: response.status, payload };
}

export function clearKunavoCache() {
  cache = { key: "", at: 0, value: null };
}

export async function loadClaudeWallet({ env, refresh = false, fetchImpl = fetch } = {}) {
  const key = String(env?.ANTHROPIC_API_KEY ?? "").trim();
  if (!key) {
    return {
      ok: false,
      available: false,
      reason: "No Claude key is stored for this workspace. Add it in Keys.",
    };
  }
  const base = baseUrl(env);
  const cacheKey = `${base}:${key.slice(-8)}`;
  const now = Date.now();
  if (!refresh && cache.value && cache.key === cacheKey && now - cache.at < TTL_MS) {
    return cache.value;
  }
  const start = monthStart();
  const end = utcDay();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const [balance, usage] = await Promise.all([
      fetchSide(`${base}/v1/balance`, key, controller.signal),
      fetchSide(
        `${base}/v1/usage?start_date=${encodeURIComponent(start)}&end_date=${encodeURIComponent(end)}&group_by=model`,
        key,
        controller.signal,
      ),
    ]);
    if (!balance.ok || !balance.payload || balance.payload.object !== "balance") {
      const value = {
        ok: false,
        available: false,
        reason:
          balance.status === 401
            ? "Kunavo refused the stored Claude key. Check the key in Keys."
            : `Kunavo did not return a balance (HTTP ${balance.status}).`,
      };
      cache = { key: cacheKey, at: now, value };
      return value;
    }
    const rows = usage.ok && Array.isArray(usage.payload?.data) ? usage.payload.data : [];
    const today = end;
    let monthInput = 0;
    let monthOutput = 0;
    let monthCost = 0;
    let monthRequests = 0;
    let todayInput = 0;
    let todayOutput = 0;
    let todayCost = 0;
    let todayRequests = 0;
    for (const row of rows) {
      const bucket = String(row?.bucket_start || "").slice(0, 10);
      const input = number(row?.input_tokens);
      const output = number(row?.output_tokens);
      const cost = number(row?.cost_usd);
      const requests = number(row?.requests);
      monthInput += input;
      monthOutput += output;
      monthCost += cost;
      monthRequests += requests;
      if (bucket === today) {
        todayInput += input;
        todayOutput += output;
        todayCost += cost;
        todayRequests += requests;
      }
    }
    const available = Math.max(0, number(balance.payload.available_usd));
    const value = {
      ok: true,
      available: true,
      currency: "USD",
      balanceUsd: number(balance.payload.balance_usd),
      reservedUsd: number(balance.payload.reserved_usd),
      availableUsd: available,
      low: available <= 1,
      thresholdUsd: 1,
      autoRecharge: String(balance.payload.auto_recharge?.status || "off"),
      monthlyLimit: balance.payload.api_key?.monthly_limit || null,
      usage: {
        start,
        end,
        todayTokens: todayInput + todayOutput,
        todayInputTokens: todayInput,
        todayOutputTokens: todayOutput,
        todayCostUsd: todayCost,
        todayRequests,
        monthTokens: monthInput + monthOutput,
        monthInputTokens: monthInput,
        monthOutputTokens: monthOutput,
        monthCostUsd: monthCost,
        monthRequests,
        usageAvailable: usage.ok,
      },
      fetchedAt: new Date(now).toISOString(),
    };
    cache = { key: cacheKey, at: now, value };
    return value;
  } catch (error) {
    const value = {
      ok: false,
      available: false,
      reason:
        error?.name === "AbortError"
          ? "Kunavo did not answer in 9 seconds."
          : "Kunavo could not be reached. The balance stays unavailable; nothing is estimated.",
    };
    cache = { key: cacheKey, at: now, value };
    return value;
  } finally {
    clearTimeout(timer);
  }
}
