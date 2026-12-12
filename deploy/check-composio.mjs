/*
 * Composio integration checks.
 *
 * Real Worker, real local D1, real tenant lookups and real route protection.
 * The Composio HTTP boundary is mocked: no account is created, no OAuth screen
 * is opened and no external tool runs. The same code path is used for the live
 * API; only the base URL and fetch are replaced in this test.
 */
import { MIGRATIONS } from "./tenant/migrations.generated.js";
import { LocalD1 } from "./tenant/local-d1.mjs";
import { PlatformStore } from "./tenant/platform-store.js";
import { AGENT_TOOL_DEFAULTS, TOOL_CATALOG, runReadToolForAgent } from "./tenant/tools.js";

const origin = "http://127.0.0.1:8798";
const apiKey = "composio-test-key-not-a-real-secret";
const worker = (await import("./worker.js")).default;

let passed = 0;
function ok(condition, label) {
  if (!condition) throw new Error(`FAIL: ${label}`);
  passed += 1;
  console.log(`ok ${passed} - ${label}`);
}

const db = new LocalD1();
for (const migration of MIGRATIONS) db.exec(migration.sql);
db.exec("PRAGMA foreign_keys = ON");

const mock = {
  authConfigs: [],
  accounts: new Map(),
  linkCalls: [],
  accountCalls: [],
  toolCalls: [],
  usageCalls: [],
  deletes: [],
  accountStatus: new Map(),
  toolMode: "ok",
  apiMode: "ok",
  deleteMode: "ok",
  nextAccount: 1,
};
const seenResponses = [];
const realFetch = globalThis.fetch;

function jsonResponse(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

globalThis.fetch = async (input, init = {}) => {
  const target = String(input);
  if (!target.startsWith("https://composio.test/api/v3.1")) {
    return jsonResponse({ error: { message: "unexpected external call" } }, 500);
  }
  if (init.headers?.["x-api-key"] !== apiKey) {
    return jsonResponse({ error: { message: "bad api key", request_id: "req-auth" } }, 401);
  }
  const url = new URL(target);
  const path = url.pathname.replace("/api/v3.1", "");
  const method = init.method || "GET";
  const body = init.body ? JSON.parse(init.body) : null;
  if (mock.apiMode === "401") {
    return jsonResponse({ error: { message: "unauthorized", request_id: "req-401" } }, 401);
  }
  if (path === "/auth_configs" && method === "GET") {
    const toolkit = url.searchParams.get("toolkit_slug");
    const items = toolkit
      ? mock.authConfigs.filter((row) => row.toolkit?.slug === toolkit)
      : mock.authConfigs;
    return jsonResponse({ items, total_items: items.length });
  }
  if (path === "/auth_configs" && method === "POST") {
    const toolkit = body.toolkit.slug;
    const created = {
      id: `ac_${toolkit}`,
      toolkit: { slug: toolkit },
      name: body.auth_config.name,
      auth_scheme: "OAUTH2",
      is_composio_managed: true,
      status: "ENABLED",
      credentials: body.auth_config.credentials || {},
    };
    mock.authConfigs.push(created);
    return jsonResponse({ auth_config: created }, 201);
  }
  if (path === "/connected_accounts/link" && method === "POST") {
    mock.linkCalls.push({ body, headers: init.headers });
    const accountId = `ca_${mock.nextAccount}_${body.alias}`;
    mock.nextAccount += 1;
    mock.accounts.set(accountId, {
      id: accountId,
      status: "INITIATED",
      toolkit: { slug: body.alias.split("_").at(-1) },
      state: { val: { email: "customer@example.test" } },
      alias: body.alias,
    });
    return jsonResponse(
      {
        redirect_url: `https://connect.composio.test/${accountId}`,
        connected_account_id: accountId,
        expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
      },
      201,
    );
  }
  const accountMatch = /^\/connected_accounts\/([A-Za-z0-9_.-]+)$/.exec(path);
  if (accountMatch && method === "GET") {
    const id = accountMatch[1];
    mock.accountCalls.push(id);
    const account = mock.accounts.get(id);
    if (!account) return jsonResponse({ error: { message: "not found" } }, 404);
    const status = mock.accountStatus.get(id) || account.status;
    return jsonResponse({
      ...account,
      status,
      status_reason: status === "EXPIRED" ? "The provider revoked the refresh token." : "",
    });
  }
  if (accountMatch && method === "DELETE") {
    if (mock.deleteMode === "500") return jsonResponse({ error: { message: "delete failed" } }, 500);
    mock.deletes.push(accountMatch[1]);
    mock.accounts.delete(accountMatch[1]);
    return jsonResponse({ success: true });
  }
  const toolMatch = /^\/tools\/execute\/([A-Z0-9_]+)$/.exec(path);
  if (toolMatch && method === "POST") {
    mock.toolCalls.push({ tool: toolMatch[1], body, headers: init.headers });
    if (mock.toolMode === "429-once") {
      mock.toolMode = "ok";
      return jsonResponse({ error: { message: "slow down", request_id: "req-rate" } }, 429, {
        "retry-after": "0",
      });
    }
    if (mock.toolMode === "429-always") {
      return jsonResponse({ error: { message: "slow down" } }, 429, { "retry-after": "0" });
    }
    if (mock.toolMode === "500") {
      return jsonResponse({ error: { message: "provider failed xoxb-1234567890-secret" } }, 500);
    }
    if (toolMatch[1] === "GOOGLESHEETS_GET_SPREADSHEET_INFO" && !body.arguments?.spreadsheetId) {
      return jsonResponse({ successful: false, error: "spreadsheet_id is required", data: {} });
    }
    return jsonResponse({
      successful: true,
      error: null,
      log_id: `log-${mock.toolCalls.length}`,
      data: {
        emailAddress: "customer@example.test",
        messagesTotal: 42,
        access_token: "must-not-be-stored",
        raw: "ya29.a0AfSecretValueThatMustNotLeak",
        nested: { refresh_token: "must-not-be-stored", visible: "ok" },
      },
    });
  }
  if (path === "/project/usage/summary" && method === "POST") {
    mock.usageCalls.push({ path, body });
    return jsonResponse({
      entities: {
        tool_calls: { unit: "count", total_quantity: "142", event_count: 142 },
        sessions: { unit: "count", total_quantity: "8", event_count: 8 },
      },
    });
  }
  if (path === "/project/usage/tool_calls" && method === "POST") {
    mock.usageCalls.push({ path, body });
    if (body.group_by === "toolkit_slug") {
      return jsonResponse({
        entity_type: "tool_calls",
        total_quantity: "142",
        groups: [
          { key: "gmail", total_quantity: "100", event_count: 100 },
          { key: "slack", total_quantity: "42", event_count: 42 },
        ],
      });
    }
    if (body.group_by === "user_id") {
      return jsonResponse({
        entity_type: "tool_calls",
        total_quantity: "142",
        groups: [{ key: `avenoris_${state.businessA}`, total_quantity: "142", event_count: 142 }],
      });
    }
    return jsonResponse({
      entity_type: "tool_calls",
      total_quantity: "142",
      groups: [{ key: "GMAIL_GET_PROFILE", total_quantity: "142", event_count: 142 }],
    });
  }
  return jsonResponse({ error: { message: `unmocked ${method} ${path}` } }, 404);
};

const env = {
  DB: db,
  APP_ORIGIN: origin,
  INTEGRATION_ENCRYPTION_KEY: "composio-test-encryption-key-32-bytes",
  COMPOSIO_API_KEY: apiKey,
  COMPOSIO_BASE_URL: "https://composio.test/api/v3.1",
  COMPOSIO_PROJECT_MONTHLY_TOOL_LIMIT: "5000",
  COMPOSIO_PLAN: "hobby",
};

let cookie = "";
let csrf = "";
function headers(extra = {}) {
  return { origin, ...(cookie ? { cookie } : {}), ...extra };
}

async function request(path, { method = "GET", body, token, serviceToken, cookieOverride, extraHeaders = {} } = {}) {
  const response = await worker.fetch(
    new Request(origin + path, {
      method,
      headers: headers({
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
        ...(method !== "GET" && method !== "HEAD" ? { "x-csrf-token": csrf } : {}),
        ...(token ? { "x-avenoris-apps": token } : {}),
        ...(serviceToken ? { "x-avenoris-composio-token": serviceToken } : {}),
        ...(cookieOverride !== undefined ? { cookie: cookieOverride } : {}),
        ...extraHeaders,
      }),
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    }),
    env,
    { waitUntil() {}, passThroughOnException() {} },
  );
  const setCookie = response.headers.get("set-cookie");
  if (setCookie) cookie = setCookie.split(";")[0];
  const text = await response.text();
  seenResponses.push(text);
  let payload = null;
  try { payload = text ? JSON.parse(text) : null; } catch { payload = null; }
  return { response, payload, text };
}

function linkToken(url) {
  return new URL(url).hash.replace(/^#/, "");
}

const state = { businessA: "", businessB: "" };
const timestamps = { now: new Date().toISOString() };

try {
  const registration = await request("/api/auth/register", {
    method: "POST",
    body: {
      email: "owner@composio.test",
      password: "Avenoris-Composio-Test-2026!",
      name: "Composio Owner",
    },
  });
  ok(registration.response.status === 201, "the platform owner account is created");
  csrf = registration.payload.csrfToken;
  const ownerId = registration.payload.user.id;
  db.prepare("UPDATE users SET platform_role = 'platform_owner' WHERE id = ?").bind(ownerId).run();

  state.businessA = crypto.randomUUID();
  state.businessB = crypto.randomUUID();
  for (const [id, name, slug] of [
    [state.businessA, "Acme Roofing", "acme-roofing"],
    [state.businessB, "Borealis Studio", "borealis-studio"],
  ]) {
    db.prepare(
      "INSERT INTO businesses (id, name, slug, industry, status, profile_json, created_at, updated_at) VALUES (?, ?, ?, 'Construction', 'active', '{}', ?, ?)",
    ).bind(id, name, slug, timestamps.now, timestamps.now).run();
  }
  db.prepare(
    "INSERT INTO business_memberships (id, business_id, user_id, role, permissions_json, status, created_at) VALUES (?, ?, ?, 'owner', '[]', 'active', ?)",
  ).bind(crypto.randomUUID(), state.businessA, ownerId, timestamps.now).run();
  for (const key of ["assistant", "research", "sales", "operations", "developer", "support", "scheduling"]) {
    db.prepare(
      "INSERT INTO agents (id, business_id, agent_key, name, enabled, config_json, created_at) VALUES (?, ?, ?, ?, 1, '{}', ?)",
    ).bind(crypto.randomUUID(), state.businessA, key, key, timestamps.now).run();
  }
  db.prepare("UPDATE sessions SET active_business_id = ? WHERE user_id = ?").bind(state.businessA, ownerId).run();

  const unauthorisedOwner = await request("/api/owner/composio", { cookieOverride: "" });
  ok(unauthorisedOwner.response.status === 401, "a browser without a session cannot read the owner app API");

  const owner = await request("/api/owner/composio");
  ok(owner.response.status === 200 && owner.payload.configured === true, "the platform owner sees the configured Composio overview");
  ok(owner.payload.catalog.length === 8, "all eight requested apps are in the catalog");
  ok(owner.payload.businesses.length === 2, "two isolated customer tenants are listed");
  ok(!owner.text.includes(apiKey), "the project API key is never returned");
  ok(owner.payload.project.limits.hobby.toolCallsPerMonth === 100000, "the official Hobby limit is reported as an assumption");

  const linkA = await request(`/api/owner/composio/businesses/${state.businessA}/link`, {
    method: "POST",
    body: {},
  });
  ok(linkA.response.status === 201 && linkA.payload.link.url.includes("/apps/#"), "the owner creates a private customer app link");
  const tokenA = linkToken(linkA.payload.link.url);
  ok(!linkA.text.includes("token_hash"), "the link response contains no stored hash");
  const storedLink = await db.prepare("SELECT token_hash, hint FROM composio_link_tokens WHERE business_id = ?").bind(state.businessA).first();
  ok(Boolean(storedLink?.token_hash) && !storedLink.token_hash.includes(tokenA), "the raw customer token is stored only as a hash");

  const linkB = await request(`/api/owner/composio/businesses/${state.businessB}/link`, { method: "POST", body: {} });
  const tokenB = linkToken(linkB.payload.link.url);
  ok(tokenA !== tokenB, "each customer receives a different link");

  const publicA = await request("/api/public/composio", { token: tokenA, cookieOverride: "" });
  ok(publicA.response.status === 200 && publicA.payload.business.name === "Acme Roofing", "link A reads only company A");
  ok(!publicA.text.includes(tokenA), "the public page does not echo its link token");
  ok(!publicA.text.includes("Borealis Studio"), "link A cannot see company B");
  const publicB = await request("/api/public/composio", { token: tokenB, cookieOverride: "" });
  ok(publicB.response.status === 200 && publicB.payload.business.name === "Borealis Studio", "link B reads only company B");
  ok(!publicB.text.includes("Acme Roofing"), "link B cannot see company A");
  const invalidLink = await request("/api/public/composio", { token: "not-a-real-token-0123456789", cookieOverride: "" });
  ok(invalidLink.response.status === 401, "an invalid customer link is rejected");

  const connectA = await request("/api/public/composio/connections/gmail/connect", {
    method: "POST",
    body: {},
    token: tokenA,
    cookieOverride: "",
  });
  ok(connectA.response.status === 201 && connectA.payload.redirectUrl.startsWith("https://connect.composio.test/"), "Gmail starts a hosted Composio sign-in");
  ok(!connectA.text.includes(apiKey), "the connect response contains no project key");
  const pendingRow = await db.prepare("SELECT status, connected_account_id FROM composio_connections WHERE business_id = ? AND toolkit_slug = 'gmail'").bind(state.businessA).first();
  ok(pendingRow.status === "pending" && Boolean(pendingRow.connected_account_id), "the connection stays pending before the customer returns");
  const authConfig = mock.authConfigs.find((row) => row.id === "ac_gmail");
  ok(Boolean(authConfig), "a managed read-only auth config is created once");
  ok(String(authConfig.credentials.scopes || "").includes("gmail.readonly"), "the managed config requests only read scopes");
  const lastLink = mock.linkCalls.at(-1);
  ok(lastLink.body.user_id === `avenoris_${state.businessA}`, "the Composio user id is bound to the Avenoris tenant");
  ok(!JSON.stringify(lastLink.body).includes(apiKey), "the link request body carries no project key");

  const callbackUrl = new URL(lastLink.body.callback_url);
  const rawCallbackState = callbackUrl.searchParams.get("state") || "";
  const accountId = pendingRow.connected_account_id;
  mock.accountStatus.set(accountId, "ACTIVE");
  const callback = await request(`${callbackUrl.pathname}${callbackUrl.search}&status=success&connected_account_id=${accountId}`, {
    cookieOverride: "",
  });
  ok(callback.response.status === 302, "the provider callback redirects back to the private page");
  ok(String(callback.response.headers.get("location")).includes("/apps/#status=connected&app=gmail"), "the callback reports the real app result");
  const verifiedRow = await db.prepare("SELECT status, last_test_tool, last_verified_at FROM composio_connections WHERE business_id = ? AND toolkit_slug = 'gmail'").bind(state.businessA).first();
  ok(verifiedRow.status === "verified", "an active account becomes healthy only after a read test");
  ok(verifiedRow.last_test_tool === "GMAIL_GET_PROFILE", "the harmless Gmail profile read is the test");
  ok(Boolean(verifiedRow.last_verified_at), "the verified time is stored");
  const replayedCallback = await request(`${callbackUrl.pathname}${callbackUrl.search}&status=success&connected_account_id=${accountId}`, { cookieOverride: "" });
  ok(replayedCallback.response.status === 302 && String(replayedCallback.response.headers.get("location")).includes("status=failed"), "a callback state cannot be used twice");

  const afterCallback = await request("/api/public/composio", { token: tokenA, cookieOverride: "" });
  ok(afterCallback.payload.connections.find((row) => row.toolkit === "gmail")?.status === "verified", "the customer page shows the verified status");
  const bBeforeConnect = await request("/api/public/composio", { token: tokenB, cookieOverride: "" });
  ok(!bBeforeConnect.payload.connections.some((row) => row.toolkit === "gmail"), "company B cannot see company A's Gmail account");

  const storedExecution = await db.prepare("SELECT result_json FROM composio_executions WHERE business_id = ? ORDER BY created_at DESC LIMIT 1").bind(state.businessA).first();
  ok(storedExecution.result_json.includes("[redacted]"), "provider tokens are redacted in stored tool output");
  ok(!storedExecution.result_json.includes("must-not-be-stored"), "the raw provider token is absent from D1");
  ok(!storedExecution.result_json.includes("ya29."), "a raw Google access token in free text is redacted");

  const ownerAfterConnect = await request("/api/owner/composio");
  const rowA = ownerAfterConnect.payload.businesses.find((row) => row.business.id === state.businessA);
  const rowB = ownerAfterConnect.payload.businesses.find((row) => row.business.id === state.businessB);
  ok(rowA.connections.some((row) => row.toolkit === "gmail" && row.status === "verified"), "the owner sees the customer association and health");
  ok(!rowB.connections.some((row) => row.toolkit === "gmail"), "the owner view keeps customer B separate");

  ok(Boolean(TOOL_CATALOG["composio.gmail"]), "the existing agent tool catalog includes a Composio read");
  ok(AGENT_TOOL_DEFAULTS.research.includes("composio.gmail"), "a research agent can be offered the Gmail read");
  const agentRead = JSON.parse(await runReadToolForAgent({
    platformStore: new PlatformStore(db),
    env,
    businessId: state.businessA,
    userId: ownerId,
    agentKey: "research",
    toolName: "composio.gmail",
    input: { query: "from:customer@example.test" },
  }));
  ok(agentRead.toolkit === "gmail" && agentRead.result?.emailAddress === "customer@example.test", "the seven-agent tool boundary can run a customer-authorized Gmail read");
  ok(!JSON.stringify(agentRead).includes("must-not-be-stored"), "the agent observation contains no provider token");
  const agentExecution = await db.prepare("SELECT actor_type, status FROM composio_executions WHERE business_id = ? AND actor_type = 'agent' ORDER BY created_at DESC LIMIT 1").bind(state.businessA).first();
  ok(agentExecution?.status === "completed", "the agent read is stored in the Composio execution log");

  const disconnect = await request(`/api/owner/composio/businesses/${state.businessA}/connections/gmail/disconnect`, {
    method: "POST",
    body: {},
  });
  ok(disconnect.response.status === 200 && disconnect.payload.connection.status === "disconnected", "the owner can disconnect a customer account");
  ok(mock.deletes.includes(accountId), "disconnect removes the account at Composio");
  const disconnectedRow = await db.prepare("SELECT connected_account_id, status FROM composio_connections WHERE business_id = ? AND toolkit_slug = 'gmail'").bind(state.businessA).first();
  ok(disconnectedRow.connected_account_id === null && disconnectedRow.status === "disconnected", "the local account id and credentials are cleared");

  const reconnect = await request("/api/public/composio/connections/gmail/connect", {
    method: "POST",
    body: {},
    token: tokenA,
    cookieOverride: "",
  });
  ok(reconnect.response.status === 201, "the customer can reconnect the same app");
  const reconnectRow = await db.prepare("SELECT connected_account_id FROM composio_connections WHERE business_id = ? AND toolkit_slug = 'gmail'").bind(state.businessA).first();
  const secondAccount = reconnectRow.connected_account_id;
  mock.accountStatus.set(secondAccount, "ACTIVE");
  const secondCallbackUrl = new URL(mock.linkCalls.at(-1).body.callback_url);
  const secondCallback = await request(`${secondCallbackUrl.pathname}${secondCallbackUrl.search}&status=success&connected_account_id=${secondAccount}`, { cookieOverride: "" });
  ok(secondCallback.response.status === 302, "the reconnect callback is accepted");
  const reconnectedStatus = await db.prepare("SELECT status FROM composio_connections WHERE business_id = ? AND toolkit_slug = 'gmail'").bind(state.businessA).first();
  ok(reconnectedStatus.status === "verified", "the reconnected account is verified again");

  mock.accountStatus.set(secondAccount, "EXPIRED");
  const expired = await request(`/api/owner/composio/businesses/${state.businessA}/connections/gmail/check`, {
    method: "POST",
    body: {},
  });
  ok(expired.response.status === 200 && expired.payload.connection.status === "expired", "an expired provider connection is shown truthfully");
  mock.accountStatus.set(secondAccount, "REVOKED");
  const revoked = await request(`/api/owner/composio/businesses/${state.businessA}/connections/gmail/check`, {
    method: "POST",
    body: {},
  });
  ok(revoked.payload.connection.status === "revoked", "a revoked provider connection is shown truthfully");
  mock.accountStatus.set(secondAccount, "ACTIVE");
  const restored = await request(`/api/owner/composio/businesses/${state.businessA}/connections/gmail/check`, {
    method: "POST",
    body: {},
  });
  ok(restored.payload.connection.status === "verified", "a healthy account can be checked again");

  const slackConnect = await request("/api/public/composio/connections/slack/connect", {
    method: "POST",
    body: {},
    token: tokenA,
    cookieOverride: "",
  });
  ok(slackConnect.response.status === 201, "Slack starts a customer flow");
  const slackAccount = (await db.prepare("SELECT connected_account_id FROM composio_connections WHERE business_id = ? AND toolkit_slug = 'slack'").bind(state.businessA).first()).connected_account_id;
  const slackCallbackUrl = new URL(mock.linkCalls.at(-1).body.callback_url);
  const mismatched = await request(`${slackCallbackUrl.pathname}${slackCallbackUrl.search}&status=success&connected_account_id=${secondAccount}`, { cookieOverride: "" });
  ok(mismatched.response.status === 302 && String(mismatched.response.headers.get("location")).includes("status=failed"), "a callback for a different account is refused");
  const slackRow = await db.prepare("SELECT status, status_reason FROM composio_connections WHERE business_id = ? AND toolkit_slug = 'slack'").bind(state.businessA).first();
  ok(slackRow.status === "failed" && slackRow.status_reason.includes("did not match"), "the mismatched connection is marked failed with a clear reason");
  ok(slackAccount !== secondAccount, "the callback cannot replace an account from another flow");
  mock.deleteMode = "500";
  const blockedReconnect = await request("/api/public/composio/connections/slack/connect", {
    method: "POST",
    body: {},
    token: tokenA,
    cookieOverride: "",
  });
  ok(blockedReconnect.response.status === 502 && blockedReconnect.payload.error.code === "COMPOSIO_RECONNECT_CLEANUP_FAILED", "a reconnect stops when the old provider account cannot be removed");
  const blockedSlack = await db.prepare("SELECT status, connected_account_id FROM composio_connections WHERE business_id = ? AND toolkit_slug = 'slack'").bind(state.businessA).first();
  ok(blockedSlack.status === "failed" && blockedSlack.connected_account_id === slackAccount, "the old account stays visible for retry instead of being forgotten");
  mock.deleteMode = "ok";

  const sheetsConnect = await request("/api/public/composio/connections/googlesheets/connect", {
    method: "POST",
    body: {},
    token: tokenA,
    cookieOverride: "",
  });
  ok(sheetsConnect.response.status === 201, `Google Sheets can start its own customer flow (${sheetsConnect.response.status}: ${sheetsConnect.text})`);
  const sheetsAccount = (await db.prepare("SELECT connected_account_id FROM composio_connections WHERE business_id = ? AND toolkit_slug = 'googlesheets'").bind(state.businessA).first()).connected_account_id;
  mock.accountStatus.set(sheetsAccount, "ACTIVE");
  const sheetsCallbackUrl = new URL(mock.linkCalls.at(-1).body.callback_url);
  await request(`${sheetsCallbackUrl.pathname}${sheetsCallbackUrl.search}&status=success&connected_account_id=${sheetsAccount}`, { cookieOverride: "" });
  const sheetsActive = await db.prepare("SELECT status, last_test_detail FROM composio_connections WHERE business_id = ? AND toolkit_slug = 'googlesheets'").bind(state.businessA).first();
  ok(sheetsActive.status === "active" && sheetsActive.last_test_detail.includes("spreadsheetId"), "Google Sheets stays active until it has a real test input");
  const sheetsVerified = await request(`/api/owner/composio/businesses/${state.businessA}/connections/googlesheets/check`, {
    method: "POST",
    body: { spreadsheetId: "1test-spreadsheet-id" },
  });
  ok(sheetsVerified.payload.connection.status === "verified", "Google Sheets becomes healthy after a harmless read with the spreadsheet id");
  const sheetsWithoutInput = await request(`/api/owner/composio/businesses/${state.businessA}/connections/googlesheets/check`, {
    method: "POST",
    body: {},
  });
  ok(sheetsWithoutInput.payload.connection.status === "verified", "a missing test input does not downgrade an already verified app");

  const badCallback = await request("/api/public/composio/callback?state=not-a-state&status=success", { cookieOverride: "" });
  ok(badCallback.response.status === 302 && String(badCallback.response.headers.get("location")).includes("status=failed"), "an unknown callback state is refused");

  const serviceResponseStart = seenResponses.length;
  const service = await request(`/api/owner/composio/businesses/${state.businessA}/service-token`, {
    method: "POST",
    body: {},
  });
  ok(service.response.status === 201 && service.payload.token.token.length > 20, "the owner can issue one n8n service token");
  let serviceToken = service.payload.token.token;
  ok(seenResponses[serviceResponseStart].includes(serviceToken), "the new service token is returned exactly once");
  ok(!seenResponses.slice(serviceResponseStart + 1).join("\n").includes(serviceToken), "later responses do not repeat the service token");
  const beforeToolCalls = mock.toolCalls.length;
  const firstRun = await request(`/api/public/composio/execute/${state.businessA}`, {
    method: "POST",
    body: { toolSlug: "GMAIL_GET_PROFILE", arguments: {}, idempotencyKey: "n8n-read-0001" },
    serviceToken,
    cookieOverride: "",
  });
  ok(firstRun.response.status === 200 && firstRun.payload.execution.status === "completed", "n8n can run an allowlisted read action with the service token");
  ok(firstRun.payload.execution.result.emailAddress === "customer@example.test", "the read result is returned to the workflow");
  ok(!JSON.stringify(firstRun.payload).includes("must-not-be-stored"), "the workflow response contains no provider token");
  const duplicateRun = await request(`/api/public/composio/execute/${state.businessA}`, {
    method: "POST",
    body: { toolSlug: "GMAIL_GET_PROFILE", arguments: {}, idempotencyKey: "n8n-read-0001" },
    serviceToken,
    cookieOverride: "",
  });
  ok(duplicateRun.payload.execution.duplicate === true, "a repeated workflow call returns the stored result");
  ok(mock.toolCalls.length === beforeToolCalls + 1, "idempotency prevents a second Composio call");
  const crossService = await request(`/api/public/composio/execute/${state.businessB}`, {
    method: "POST",
    body: { toolSlug: "GMAIL_GET_PROFILE", arguments: {}, idempotencyKey: "n8n-read-0002" },
    serviceToken,
    cookieOverride: "",
  });
  ok(crossService.response.status === 401, "a service token cannot execute for another tenant");

  const deniedTool = await request(`/api/public/composio/execute/${state.businessA}`, {
    method: "POST",
    body: { toolSlug: "GMAIL_SEND_EMAIL", arguments: {}, idempotencyKey: "n8n-write-0001" },
    serviceToken,
    cookieOverride: "",
  });
  ok(deniedTool.response.status === 403, "an arbitrary write tool is rejected before Composio is called");
  ok(mock.toolCalls.length === beforeToolCalls + 1, "the denied write made no provider call");

  mock.toolMode = "429-once";
  const retried = await request(`/api/public/composio/execute/${state.businessA}`, {
    method: "POST",
    body: { toolSlug: "GMAIL_GET_PROFILE", arguments: {}, idempotencyKey: "n8n-read-retry-0001" },
    serviceToken,
    cookieOverride: "",
  });
  ok(retried.response.status === 200 && retried.payload.execution.status === "completed", "a single 429 is retried and then succeeds");

  mock.toolMode = "429-always";
  const rateLimited = await request(`/api/public/composio/execute/${state.businessA}`, {
    method: "POST",
    body: { toolSlug: "GMAIL_GET_PROFILE", arguments: {}, idempotencyKey: "n8n-read-rate-0001" },
    serviceToken,
    cookieOverride: "",
  });
  ok(rateLimited.response.status === 502, "a persistent 429 fails safely after bounded retries");
  ok(rateLimited.payload.error.code === "COMPOSIO_RATE_LIMITED", "the caller sees a rate-limit code, not a provider secret");
  mock.toolMode = "ok";

  mock.toolMode = "500";
  const failed = await request(`/api/public/composio/execute/${state.businessA}`, {
    method: "POST",
    body: { toolSlug: "GMAIL_GET_PROFILE", arguments: {}, idempotencyKey: "n8n-read-fail-0001" },
    serviceToken,
    cookieOverride: "",
  });
  ok(failed.response.status === 502, "a failed provider call returns a safe upstream error");
  ok(!failed.text.includes(apiKey), "the failed response contains no project key");
  ok(!failed.text.includes("xoxb-1234567890-secret"), "a raw Slack token in a provider error is redacted");
  const failedRow = await db.prepare("SELECT status, error_message FROM composio_executions WHERE business_id = ? AND idempotency_key = 'n8n-read-fail-0001'").bind(state.businessA).first();
  ok(failedRow.status === "failed" && !String(failedRow.error_message).includes(apiKey), "the failure is stored without a secret");
  ok(!String(failedRow.error_message).includes("xoxb-1234567890-secret"), "a provider token in a stored error is redacted");
  mock.toolMode = "ok";

  const oldServiceToken = serviceToken;
  const rotated = await request(`/api/owner/composio/businesses/${state.businessA}/service-token`, {
    method: "POST",
    body: {},
  });
  serviceToken = rotated.payload.token.token;
  ok(rotated.response.status === 201 && serviceToken !== oldServiceToken, "the owner can rotate the n8n service token");
  const oldTokenRun = await request(`/api/public/composio/execute/${state.businessA}`, {
    method: "POST",
    body: { toolSlug: "GMAIL_GET_PROFILE", arguments: {}, idempotencyKey: "n8n-old-token-0001" },
    serviceToken: oldServiceToken,
    cookieOverride: "",
  });
  ok(oldTokenRun.response.status === 401, "the previous n8n token stops working after rotation");

  const sync = await request("/api/owner/composio/usage", { method: "POST", body: {} });
  ok(sync.response.status === 200 && sync.payload.usage.totals.toolCalls === 142, "the official project usage is read");
  ok(sync.payload.usage.byToolkit.some((row) => row.key === "gmail" && row.count === 100), "usage is grouped by toolkit");
  const ownerUsage = await request("/api/owner/composio");
  ok(ownerUsage.payload.project.reported.totals.toolCalls === 142, "the owner overview shows the cached reported usage");
  ok(ownerUsage.payload.project.local.toolCalls >= 3, "local usage tracks the calls that passed the guard");
  ok((ownerUsage.payload.recentFailures || []).some((row) => row.status === "failed"), "the owner sees stored failed calls");
  ok((ownerUsage.payload.project.reported.byToolkit || []).some((row) => row.key === "gmail"), "the owner sees usage per integration");

  const limits = await request(`/api/owner/composio/businesses/${state.businessA}/limits`, {
    method: "PUT",
    body: { monthlyToolLimit: 1, monthlyFailureLimit: 50, enabled: true },
  });
  ok(limits.response.status === 200 && limits.payload.limits.monthlyToolLimit === 1, "the owner can set a conservative usage limit");
  const limited = await request(`/api/public/composio/execute/${state.businessA}`, {
    method: "POST",
    body: { toolSlug: "GMAIL_GET_PROFILE", arguments: {}, idempotencyKey: "n8n-read-limit-0001" },
    serviceToken,
    cookieOverride: "",
  });
  ok(limited.response.status === 429 && limited.payload.error.code === "COMPOSIO_TENANT_LIMIT_REACHED", "a reached limit fails closed before a provider call");
  const limitCheck = await request(`/api/owner/composio/businesses/${state.businessA}/connections/gmail/check`, {
    method: "POST",
    body: {},
  });
  ok(limitCheck.payload.connection.status === "verified", "a usage guard does not mark a healthy connection failed");
  ok(limitCheck.payload.connection.lastTestDetail.includes("monthly"), "the check explains that the monthly limit blocked the test");
  await request(`/api/owner/composio/businesses/${state.businessA}/service-token`, { method: "DELETE", body: {} });
  const revokedTokenRun = await request(`/api/public/composio/execute/${state.businessA}`, {
    method: "POST",
    body: { toolSlug: "GMAIL_GET_PROFILE", arguments: {}, idempotencyKey: "n8n-revoked-token-0001" },
    serviceToken,
    cookieOverride: "",
  });
  ok(revokedTokenRun.response.status === 401, "a revoked n8n token cannot execute");

  const businessView = await request("/api/business/integrations/composio");
  ok(businessView.response.status === 200 && businessView.payload.business.name === "Acme Roofing", "the business dashboard reads only its own app view");
  ok(!businessView.text.includes("Borealis Studio"), "the business dashboard cannot see another customer");
  ok(businessView.payload.links === undefined, "the business view does not expose customer link hashes");

  const secondLink = await request(`/api/owner/composio/businesses/${state.businessA}/link`, { method: "POST", body: {} });
  const newTokenA = linkToken(secondLink.payload.link.url);
  ok((await request("/api/public/composio", { token: tokenA, cookieOverride: "" })).response.status === 410, "replacing a link invalidates the old token");
  ok((await request("/api/public/composio", { token: newTokenA, cookieOverride: "" })).response.status === 200, "the replacement link works");
  await request(`/api/owner/composio/businesses/${state.businessA}/link`, { method: "DELETE", body: {} });
  ok((await request("/api/public/composio", { token: newTokenA, cookieOverride: "" })).response.status === 410, "a revoked link closes the customer page");

  mock.apiMode = "401";
  const failedConfig = await request(`/api/public/composio/connections/slack/connect`, {
    method: "POST",
    body: {},
    token: tokenB,
    cookieOverride: "",
  });
  ok(failedConfig.response.status === 502, "a rejected Composio API key is reported as an upstream failure");
  ok(!failedConfig.text.includes("bad api key"), "the upstream error body is not exposed");
  mock.apiMode = "ok";

  const secretLeak = seenResponses.join("\n");
  ok(!secretLeak.includes(apiKey), "no response in the entire scenario contains the project API key");

  const allRows = [];
  for (const table of [
    "composio_auth_configs",
    "composio_connections",
    "composio_link_states",
    "composio_link_tokens",
    "composio_service_tokens",
    "composio_executions",
    "composio_events",
    "composio_usage",
    "composio_usage_cache",
  ]) {
    const result = db.prepare(`SELECT * FROM ${table}`).all();
    allRows.push(...(result.results || []));
  }
  const storedData = JSON.stringify(allRows);
  ok(!storedData.includes(apiKey), "the project API key is not stored in any Composio table");
  ok(!storedData.includes(serviceToken), "the n8n service token is stored only as a hash");
  ok(!storedData.includes(tokenA) && !storedData.includes(newTokenA), "customer link tokens are stored only as hashes");
  ok(Boolean(rawCallbackState) && !storedData.includes(rawCallbackState), "the raw OAuth callback state is not stored");

  db.prepare("DELETE FROM businesses WHERE id = ?").bind(state.businessB).run();
  const bConnections = await db.prepare("SELECT COUNT(*) AS count FROM composio_connections WHERE business_id = ?").bind(state.businessB).first();
  ok(Number(bConnections.count) === 0, "deleting a tenant removes its Composio rows");

  const health = await request("/api/health");
  ok(health.response.status === 200, "the existing Worker health endpoint still works");

  const unauthorisedBusiness = await request("/api/business/integrations/composio", { cookieOverride: "" });
  ok(unauthorisedBusiness.response.status === 401, "the app API cannot be read without a session");

  console.log(`\n${passed} Composio checks passed. D1 was local SQLite; the Composio API boundary was mocked. No external account was created and no tool ran outside the test.`);
} finally {
  globalThis.fetch = realFetch;
}
