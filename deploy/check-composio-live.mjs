/*
 * Read-only Composio connectivity probe.
 *
 * Run with COMPOSIO_API_KEY in the environment:
 *   COMPOSIO_API_KEY=... bun deploy/check-composio-live.mjs
 *
 * It makes three GET/read-only report calls and creates nothing:
 *   GET  /auth_configs
 *   GET  /connected_accounts
 *   POST /project/usage/summary   (a read report, no mutation)
 *
 * Without a key it prints "skipped" and exits 0, so it is safe in a normal
 * check run. The key is never printed. No OAuth flow and no tool call is made.
 */
const apiKey = String(process.env.COMPOSIO_API_KEY || "").trim();
const base = String(process.env.COMPOSIO_BASE_URL || "https://backend.composio.dev/api/v3.1").replace(/\/+$/, "");

if (!apiKey) {
  console.log("skipped: COMPOSIO_API_KEY is not set. This is a live, read-only probe; it cannot run without a real project key.");
  process.exit(0);
}

const now = new Date();
const from = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);

async function probe(label, path, init = {}) {
  const response = await fetch(`${base}${path}`, {
    ...init,
    headers: {
      "x-api-key": apiKey,
      "content-type": "application/json",
      ...(init.headers || {}),
    },
  });
  const text = await response.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = null; }
  if (!response.ok) {
    const code = body?.error?.code || body?.error?.message || "request_failed";
    console.error(`failed ${label}: HTTP ${response.status} (${String(code).slice(0, 160)})`);
    process.exitCode = 1;
    return null;
  }
  const requestId = response.headers.get("x-request-id") || body?.request_id || "";
  console.log(`ok ${label}: HTTP ${response.status}${requestId ? ` request=${String(requestId).slice(0, 80)}` : ""}`);
  return body;
}

const authConfigs = await probe("auth configs", "/auth_configs?limit=5");
if (authConfigs) {
  console.log(`  managed auth configs visible: ${Number(authConfigs.total_items || authConfigs.items?.length || 0)}`);
}

const accounts = await probe("connected accounts", "/connected_accounts?limit=5");
if (accounts) {
  console.log(`  connected accounts visible: ${Number(accounts.total_items || accounts.items?.length || 0)}`);
  const statuses = (accounts.items || []).reduce((map, item) => {
    map[item.status] = (map[item.status] || 0) + 1;
    return map;
  }, {});
  console.log(`  statuses: ${JSON.stringify(statuses)}`);
}

const usage = await probe("project usage", "/project/usage/summary", {
  method: "POST",
  body: JSON.stringify({ from, to: now.getTime(), entity_types: ["tool_calls", "sessions"] }),
});
if (usage) {
  const toolCalls = usage.entities?.tool_calls?.total_quantity ?? "0";
  const sessions = usage.entities?.sessions?.total_quantity ?? "0";
  console.log(`  this month: ${toolCalls} tool calls, ${sessions} sessions`);
}

console.log("Read-only probe finished. No account, auth config, link or tool execution was created.");
