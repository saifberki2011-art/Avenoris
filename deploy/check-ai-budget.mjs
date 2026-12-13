/* Free-provider AI budget checks.

   The first half exercises the ledger directly: admission, the per-agent gate,
   the urgent reserve, the monthly gate, failed-call release, warnings, the
   rolling window, validation and tenant-scoped result reuse. The second half
   runs the real Worker with an in-process D1 and a fake Groq endpoint, so the
   HTTP route, task queue, resume path and no-retry-on-429 behaviour are proven
   without a network call or a paid provider. */
import { readFileSync, readdirSync } from "node:fs";
import worker from "./worker.js";
import { LocalD1 } from "./tenant/local-d1.mjs";
import { TenantStore } from "./tenant/store.js";
import { PlatformStore } from "./tenant/platform-store.js";
import { permissionsForRole, sha256 } from "./tenant/auth.js";
import {
  AI_AGENT_LIMITS,
  DEFAULT_AI_BUDGET,
  MINUTE_WINDOW_MS,
  GROQ_FREE_PLAN,
  WARNING_THRESHOLDS,
  admitAgentRequest,
  aiCacheKey,
  budgetSettings,
  budgetSnapshot,
  estimateAgentRequestTokens,
  nextCapacityAt,
  readCachedResult,
  saveBudgetSettings,
  settleAgentRequest,
  writeCachedResult,
} from "./tenant/ai-budget.js";

let passed = 0;
function assert(condition, label) {
  if (!condition) throw new Error(`FAIL: ${label}`);
  passed += 1;
  console.log(`ok ${passed} - ${label}`);
}

const migrationFiles = readdirSync(new URL("./db/migrations/", import.meta.url))
  .filter((name) => name.endsWith(".sql"))
  .sort();

function migrate(db) {
  for (const name of migrationFiles) {
    db.exec(readFileSync(new URL(`./db/migrations/${name}`, import.meta.url), "utf8"));
  }
  db.exec("PRAGMA foreign_keys = ON");
}

function seedBusiness(db, tag) {
  const now = new Date().toISOString();
  const userId = `user-${tag}`;
  const businessId = `business-${tag}`;
  db.exec(
    `INSERT INTO users (id, email, display_name, password_hash, platform_role, status, created_at, updated_at)
     VALUES ('${userId}', '${tag}@budget.test', 'Budget Owner', 'hash', 'user', 'active', '${now}', '${now}');
     INSERT INTO businesses (id, name, slug, industry, status, profile_json, created_at, updated_at)
     VALUES ('${businessId}', 'Budget ${tag}', 'budget-${tag}', 'Other', 'active', '{}', '${now}', '${now}');
     INSERT INTO business_memberships (id, business_id, user_id, role, permissions_json, status, created_at)
     VALUES ('member-${tag}', '${businessId}', '${userId}', 'owner', '${JSON.stringify(permissionsForRole("owner"))}', 'active', '${now}');`,
  );
  for (const key of ["assistant", "research", "sales", "operations", "developer", "support", "scheduling"]) {
    db.exec(
      `INSERT INTO agents (id, business_id, agent_key, name, enabled, config_json, created_at)
       VALUES ('agent-${tag}-${key}', '${businessId}', '${key}', '${key}', 1, '{}', '${now}')`,
    );
  }
  return { userId, businessId };
}

/* ------------------------------------------------------------ direct ledger */

const directDb = new LocalD1();
migrate(directDb);
const a = seedBusiness(directDb, "direct");
const directStore = new PlatformStore(directDb);

const initial = await budgetSettings(directStore, a.businessId);
assert(initial.dailyTokenLimit === 140000, "the default daily token cap is 70% of 200,000");
assert(initial.dailyRequestLimit === 700, "the default daily request cap is 70% of 1,000");
assert(initial.minuteTokenLimit === 5600, "the default minute token cap is 70% of 8,000");
assert(initial.minuteRequestLimit === 21, "the default minute request cap is 70% of 30");
assert(initial.monthlyTokenLimit === 3_600_000, "a monthly token cap is set");
assert(initial.agents.length === 7, "all seven agents have a budget row");
assert(
  initial.agents.reduce((sum, agent) => sum + agent.dailyTokenLimit, 0) === 140000,
  "the per-agent token caps add up to the combined cap",
);
assert(
  initial.agents.reduce((sum, agent) => sum + agent.dailyRequestLimit, 0) === 700,
  "the per-agent request caps add up to the combined cap",
);
assert(GROQ_FREE_PLAN.requestsPerDay === 1000 && GROQ_FREE_PLAN.tokensPerDay === 200000, "the published Groq free allowance is recorded exactly");
assert(
  initial.agents.find((agent) => agent.key === "assistant").dailyTokenLimit === 35000,
  "Assistant receives the largest share",
);
assert(
  initial.agents.find((agent) => agent.key === "scheduling").dailyTokenLimit === 10000,
  "Scheduling receives the smallest share",
);

/* Per-minute concurrency on an isolated workspace. Six requests reserve 1,000
   tokens each against a 3,000-token minute cap. Exactly three must enter. */
const minuteTenant = seedBusiness(directDb, "minute");
await saveBudgetSettings({
  platformStore: directStore,
  businessId: minuteTenant.businessId,
  userId: minuteTenant.userId,
  input: { minuteTokenLimit: 3000, minuteRequestLimit: 30 },
});
const minuteNow = new Date();
const minuteAdmissions = await Promise.all(
  Array.from({ length: 6 }, () =>
    admitAgentRequest({
      platformStore: directStore,
      businessId: minuteTenant.businessId,
      agentKey: "research",
      provider: "groq",
      model: "openai/gpt-oss-20b",
      estimatedTokens: 1000,
      now: minuteNow,
    }),
  ),
);
const minuteAllowed = minuteAdmissions.filter((result) => result.allowed);
const minuteDenied = minuteAdmissions.filter((result) => !result.allowed);
assert(minuteAllowed.length === 3, "atomic admission lets exactly three 1,000-token requests into a 3,000-token minute");
assert(minuteDenied.length === 3, "the other three simultaneous requests are refused");
assert(
  minuteDenied.every((result) => result.code === "AI_BUDGET_EXHAUSTED"),
  "a minute block is reported as exhausted",
);
assert(
  minuteDenied.every((result) => {
    const wait = Date.parse(result.retryAt) - minuteNow.getTime();
    return wait >= 55_000 && wait <= 61_000;
  }),
  "the minute retry time is the first row expiry, not a full day",
);
const minuteSnapshot = await budgetSnapshot(directStore, minuteTenant.businessId, minuteNow);
assert(
  minuteSnapshot.minute.tokens === 3000 && minuteSnapshot.minute.requests === 3,
  "the snapshot tracks actual minute tokens and requests",
);
assert(minuteSnapshot.minute.tokenPercent === 100, "the minute usage reaches the configured cap");
const minuteAfterRelease = await admitAgentRequest({
  platformStore: directStore,
  businessId: minuteTenant.businessId,
  agentKey: "research",
  provider: "groq",
  model: "openai/gpt-oss-20b",
  estimatedTokens: 1000,
  now: new Date(minuteNow.getTime() + MINUTE_WINDOW_MS + 1000),
});
assert(minuteAfterRelease.allowed === true, "a queued request is admitted after the minute window frees capacity");
assert(
  nextCapacityAt(
    [
      { created_at: minuteNow.toISOString(), tokens: 1000 },
      { created_at: minuteNow.toISOString(), tokens: 1000 },
      { created_at: minuteNow.toISOString(), tokens: 1000 },
    ],
    { tokenLimit: 3000, requestLimit: 21, estimatedTokens: 1000, windowMs: MINUTE_WINDOW_MS, now: minuteNow },
  ) === new Date(minuteNow.getTime() + MINUTE_WINDOW_MS).toISOString(),
  "the next-capacity helper returns the exact expiry time",
);

/* The request dimension has its own minute gate. */
const minuteRequestTenant = seedBusiness(directDb, "minute-req");
await saveBudgetSettings({
  platformStore: directStore,
  businessId: minuteRequestTenant.businessId,
  userId: minuteRequestTenant.userId,
  input: { minuteTokenLimit: 8000, minuteRequestLimit: 5 },
});
const requestNow = new Date();
const requestAdmissions = await Promise.all(
  Array.from({ length: 8 }, () =>
    admitAgentRequest({
      platformStore: directStore,
      businessId: minuteRequestTenant.businessId,
      agentKey: "support",
      provider: "groq",
      model: "openai/gpt-oss-20b",
      estimatedTokens: 100,
      now: requestNow,
    }),
  ),
);
assert(
  requestAdmissions.filter((result) => result.allowed).length === 5,
  "the minute request cap admits exactly five simultaneous requests",
);
assert(
  requestAdmissions.filter((result) => !result.allowed).length === 3,
  "the minute request cap refuses the remaining simultaneous requests",
);

const estimate = estimateAgentRequestTokens({
  systemPrompt: "x".repeat(400),
  prompt: "y".repeat(2000),
  context: "z".repeat(1000),
  maxOutputTokens: AI_AGENT_LIMITS.maxOutputTokens,
});
assert(estimate === 1170, "a request estimate includes prompt, context and output");

const first = await admitAgentRequest({
  platformStore: directStore,
  businessId: a.businessId,
  agentKey: "research",
  provider: "groq",
  model: "openai/gpt-oss-20b",
  estimatedTokens: 1000,
  now: new Date(),
});
assert(first.allowed === true && first.ledgerId, "a request within budget is admitted with a ledger row");
const afterAdmit = await budgetSnapshot(directStore, a.businessId);
assert(afterAdmit.used.tokens === 1000, "the reserved estimate counts while the call is in flight");
assert(afterAdmit.used.requests === 1, "one admitted request is counted");
assert(
  afterAdmit.agents.find((agent) => agent.key === "research").usedTokens === 1000,
  "the reservation is attributed to the agent",
);

await settleAgentRequest({
  platformStore: directStore,
  ledgerId: first.ledgerId,
  usage: { inputTokens: 900, outputTokens: 300, totalTokens: 1200 },
  status: "completed",
  estimatedTokens: 1000,
  now: new Date(),
});
const afterSettle = await budgetSnapshot(directStore, a.businessId);
assert(afterSettle.used.tokens === 1200, "the provider-reported token count replaces the estimate");
assert(afterSettle.agents.find((agent) => agent.key === "research").usedTokens === 1200, "settlement stays on the same agent");

/* Per-agent gate and urgent reserve. */
const current = await budgetSettings(directStore, a.businessId);
await saveBudgetSettings({
  platformStore: directStore,
  businessId: a.businessId,
  userId: a.userId,
  input: {
    agents: current.agents.map((agent) =>
      agent.key === "assistant"
        ? { ...agent, dailyTokenLimit: 1000, dailyRequestLimit: 10, priority: "high" }
        : { ...agent },
    ),
  },
});
const assistantFirst = await admitAgentRequest({
  platformStore: directStore,
  businessId: a.businessId,
  agentKey: "assistant",
  provider: "groq",
  model: "openai/gpt-oss-20b",
  estimatedTokens: 800,
  priority: "normal",
  now: new Date(),
});
assert(assistantFirst.allowed === true, "a normal task can use the routine part of an agent budget");
const assistantReserve = await admitAgentRequest({
  platformStore: directStore,
  businessId: a.businessId,
  agentKey: "assistant",
  provider: "groq",
  model: "openai/gpt-oss-20b",
  estimatedTokens: 100,
  priority: "normal",
  now: new Date(),
});
assert(assistantReserve.allowed === false, "a normal task stops at the urgent reserve");
assert(assistantReserve.code === "AI_BUDGET_RESERVED", "the reserved answer is reported separately from a hard cap");
assert(assistantReserve.retryAt, "a reserved answer includes the next capacity time");
const assistantUrgent = await admitAgentRequest({
  platformStore: directStore,
  businessId: a.businessId,
  agentKey: "assistant",
  provider: "groq",
  model: "openai/gpt-oss-20b",
  estimatedTokens: 100,
  priority: "urgent",
  now: new Date(),
});
assert(assistantUrgent.allowed === true, "an urgent task can use the reserve");
const assistantCap = await admitAgentRequest({
  platformStore: directStore,
  businessId: a.businessId,
  agentKey: "assistant",
  provider: "groq",
  model: "openai/gpt-oss-20b",
  estimatedTokens: 200,
  priority: "urgent",
  now: new Date(),
});
assert(assistantCap.allowed === false && assistantCap.code === "AI_BUDGET_EXHAUSTED", "an agent cannot exceed its own hard cap");
const researchStillOpen = await admitAgentRequest({
  platformStore: directStore,
  businessId: a.businessId,
  agentKey: "research",
  provider: "groq",
  model: "openai/gpt-oss-20b",
  estimatedTokens: 200,
  now: new Date(),
});
assert(researchStillOpen.allowed === true, "one agent's cap does not block another agent");

/* A failed call releases its token reservation but counts as a request. */
const failed = await admitAgentRequest({
  platformStore: directStore,
  businessId: a.businessId,
  agentKey: "scheduling",
  provider: "groq",
  model: "openai/gpt-oss-20b",
  estimatedTokens: 400,
  now: new Date(),
});
const beforeFailedSettle = await budgetSnapshot(directStore, a.businessId);
await settleAgentRequest({
  platformStore: directStore,
  ledgerId: failed.ledgerId,
  usage: null,
  status: "failed",
  estimatedTokens: 400,
  now: new Date(),
});
const afterFailedSettle = await budgetSnapshot(directStore, a.businessId);
assert(afterFailedSettle.used.tokens === beforeFailedSettle.used.tokens - 400, "a failed call releases its token reservation");
assert(afterFailedSettle.used.requests === beforeFailedSettle.used.requests, "a failed call still counts as a request");

/* Warnings are visible at the fixed thresholds. */
const now = new Date();
await directDb
  .prepare(
    `INSERT INTO ai_budget_ledger
       (id, business_id, agent_key, provider, model, estimated_tokens, actual_tokens,
        token_source, status, created_at, settled_at)
     VALUES ('warning-row', ?, 'sales', 'groq', 'openai/gpt-oss-20b', 0, 98000, 'provider',
             'completed', ?, ?)`,
  )
  .bind(a.businessId, now.toISOString(), now.toISOString())
  .run();
const warned = await budgetSnapshot(directStore, a.businessId);
assert(WARNING_THRESHOLDS.join(",") === "70,85,95", "the warning thresholds are 70, 85 and 95 percent");
assert(warned.warnings.some((warning) => warning.threshold === 70), "a 70 percent usage produces a warning");
assert(warned.warningLevel !== "ok", "the warning level is not reported as quiet");

/* The rolling window ignores an older row. */
await directDb
  .prepare(
    `INSERT INTO ai_budget_ledger
       (id, business_id, agent_key, provider, model, estimated_tokens, actual_tokens,
        token_source, status, created_at, settled_at)
     VALUES ('old-row', ?, 'developer', 'groq', 'openai/gpt-oss-20b', 0, 50000, 'provider',
             'completed', ?, ?)`,
  )
  .bind(
    a.businessId,
    new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString(),
    new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString(),
  )
  .run();
const rolled = await budgetSnapshot(directStore, a.businessId);
assert(
  rolled.agents.find((agent) => agent.key === "developer").usedTokens === 0,
  "usage older than the rolling 24-hour window is not counted",
);

/* Result reuse is tenant-scoped. */
const cacheKey = await aiCacheKey({
  agentKey: "research",
  provider: "groq",
  model: "openai/gpt-oss-20b",
  systemPrompt: "system",
  prompt: "a repeated question",
  context: "same context",
});
await writeCachedResult({
  platformStore: directStore,
  businessId: a.businessId,
  agentKey: "research",
  provider: "groq",
  model: "openai/gpt-oss-20b",
  cacheKey,
  output: "A stored answer.",
  tokensSaved: 500,
  now: new Date(),
});
const cacheHit = await readCachedResult({
  platformStore: directStore,
  businessId: a.businessId,
  agentKey: "research",
  cacheKey,
  now: new Date(),
});
assert(cacheHit?.output === "A stored answer.", "an identical recent request reuses the stored output");
assert(cacheHit.tokensSaved === 500, "the saved token count is reported with the cached answer");
const b = seedBusiness(directDb, "other");
const crossTenantCache = await readCachedResult({
  platformStore: directStore,
  businessId: b.businessId,
  agentKey: "research",
  cacheKey,
  now: new Date(),
});
assert(crossTenantCache === null, "a cached answer never crosses the tenant boundary");

/* Monthly gate on an isolated workspace. */
const monthCurrent = await budgetSettings(directStore, b.businessId);
await saveBudgetSettings({
  platformStore: directStore,
  businessId: b.businessId,
  userId: b.userId,
  input: {
    monthlyTokenLimit: 10000,
    monthlyRequestLimit: 1000,
    agents: monthCurrent.agents.map((agent) =>
      agent.key === "support"
        ? { ...agent, dailyTokenLimit: 1000, dailyRequestLimit: 10 }
        : { ...agent },
    ),
  },
});
await directDb
  .prepare(
    `INSERT INTO ai_budget_ledger
       (id, business_id, agent_key, provider, model, estimated_tokens, actual_tokens,
        token_source, status, created_at, settled_at)
     VALUES ('month-row', ?, 'support', 'groq', 'openai/gpt-oss-20b', 0, 9500, 'provider',
             'completed', ?, ?)`,
  )
  .bind(b.businessId, new Date().toISOString(), new Date().toISOString())
  .run();
const monthlyBlocked = await admitAgentRequest({
  platformStore: directStore,
  businessId: b.businessId,
  agentKey: "support",
  provider: "groq",
  model: "openai/gpt-oss-20b",
  estimatedTokens: 600,
  now: new Date(),
});
assert(monthlyBlocked.allowed === false, "a monthly token cap is enforced");
assert(monthlyBlocked.code === "AI_BUDGET_EXHAUSTED", "the monthly block is reported as exhausted");

/* Groq applies one allowance to the whole organization. A second workspace
   must not get its own copy of the same free bucket. */
const shared = seedBusiness(directDb, "shared");
const globalRow = await directStore.first(
  `SELECT COALESCE(SUM(COALESCE(actual_tokens, estimated_tokens)), 0) AS tokens
     FROM ai_budget_ledger
    WHERE provider = 'groq' AND created_at >= ?`,
  new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
);
const globalCap = Math.floor(GROQ_FREE_PLAN.tokensPerDay * 0.7);
const fill = Math.max(0, globalCap - Number(globalRow?.tokens || 0) - 100);
await directDb
  .prepare(
    `INSERT INTO ai_budget_ledger
       (id, business_id, agent_key, provider, model, estimated_tokens, actual_tokens,
        token_source, status, created_at, settled_at)
     VALUES ('shared-fill-row', ?, 'sales', 'groq', 'openai/gpt-oss-20b', 0, ?, 'provider',
             'completed', ?, ?)`,
  )
  .bind(a.businessId, fill, new Date().toISOString(), new Date().toISOString())
  .run();
const sharedBlocked = await admitAgentRequest({
  platformStore: directStore,
  businessId: shared.businessId,
  agentKey: "research",
  provider: "groq",
  model: "openai/gpt-oss-20b",
  estimatedTokens: 500,
  now: new Date(),
});
assert(
  sharedBlocked.allowed === false && sharedBlocked.code === "AI_BUDGET_EXHAUSTED",
  "a second workspace cannot spend the shared Groq allowance twice",
);

/* Validation. */
let rejected = false;
try {
  await saveBudgetSettings({
    platformStore: directStore,
    businessId: a.businessId,
    userId: a.userId,
    input: { dailyTokenLimit: 500 },
  });
} catch (error) {
  rejected = error?.code === "INVALID_BUDGET";
}
assert(rejected, "a cap below the validation floor is refused");
let minuteRejected = false;
try {
  await saveBudgetSettings({
    platformStore: directStore,
    businessId: a.businessId,
    userId: a.userId,
    input: { minuteTokenLimit: 1000 },
  });
} catch (error) {
  minuteRejected = error?.code === "INVALID_BUDGET";
}
assert(minuteRejected, "a minute cap below the safe floor is refused");

/* ------------------------------------------------------- Worker integration */

const liveDb = new LocalD1();
migrate(liveDb);
const live = seedBusiness(liveDb, "live");
const liveNow = new Date().toISOString();
const sessionToken = "budget-session-token-2026";
const csrfToken = "budget-csrf-token-2026";
const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
await liveDb
  .prepare(
    `INSERT INTO sessions
       (token_hash, user_id, active_business_id, csrf_token, created_at, expires_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  )
  .bind(
    await sha256(sessionToken),
    live.userId,
    live.businessId,
    csrfToken,
    liveNow,
    expiresAt,
    liveNow,
  )
  .run();

const origin = "https://ai-budget.test";
const provider = { calls: [], mode: "ok" };
globalThis.fetch = async (input, init = {}) => {
  const url = String(input);
  if (url.includes("anthropic") || url.includes("kunavo") || url.includes("claude")) {
    throw new Error(`An agent path tried to reach Claude: ${url}`);
  }
  if (url !== "https://api.groq.com/openai/v1/chat/completions") {
    throw new Error(`Unexpected network call: ${url}`);
  }
  provider.calls.push({ url, body: JSON.parse(init.body || "{}") });
  if (provider.mode === "rate") {
    return new Response(
      JSON.stringify({ error: { message: "Rate limit reached for openai/gpt-oss-20b." } }),
      {
        status: 429,
        headers: {
          "content-type": "application/json",
          "retry-after": "60",
          "x-ratelimit-limit-requests": "1000",
          "x-ratelimit-remaining-requests": "0",
          "x-ratelimit-reset-requests": "1m0s",
        },
      },
    );
  }
  return new Response(
    JSON.stringify({
      id: `chatcmpl-${provider.calls.length}`,
      choices: [{ message: { role: "assistant", content: "A concise free-provider answer." } }],
      usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
};

const env = {
  DB: liveDb,
  APP_ORIGIN: origin,
  AI_PROVIDER: "groq",
  AI_CHAT_PROVIDER: "anthropic",
  GROQ_API_KEY: "budget-free-key",
  AI_RETRY_PER_PROVIDER: "1",
  AI_DISABLED_AGENTS: "",
};

async function request(path, { method = "GET", body = null, csrf = false } = {}) {
  const headers = new Headers({ cookie: `__Host-avenoris_session=${sessionToken}` });
  if (body) headers.set("content-type", "application/json");
  if (method !== "GET") {
    headers.set("origin", origin);
    if (csrf) headers.set("x-csrf-token", csrfToken);
  }
  const response = await worker.fetch(
    new Request(origin + path, {
      method,
      headers,
      ...(body ? { body: JSON.stringify(body) } : {}),
    }),
    env,
    { waitUntil() {}, passThroughOnException() {} },
  );
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  return { status: response.status, payload };
}

const budgetApi = await request("/api/business/ai-budget");
assert(budgetApi.status === 200, "the owner can read the AI budget");
assert(budgetApi.payload.budget.settings.dailyTokenLimit === 140000, "the API returns the default combined cap");
assert(budgetApi.payload.budget.settings.minuteTokenLimit === 5600, "the API returns the minute token cap");
assert(budgetApi.payload.budget.settings.minuteRequestLimit === 21, "the API returns the minute request cap");
assert(budgetApi.payload.budget.minute?.tokenLimit === 5600, "the API returns minute usage and its limit");
assert(budgetApi.payload.budget.agents.length === 7, "the API returns every agent budget");

const firstTask = await request(`/api/business/agents/assistant/tasks`, {
  method: "POST",
  body: { prompt: "Draft a short checklist for a discovery meeting." },
  csrf: true,
});
assert(firstTask.status === 201, "a real agent task is accepted on the free provider");
assert(firstTask.payload.task.status === "completed", "the task completes with the provider answer");
assert(provider.calls.length === 1 && provider.calls[0].url.includes("api.groq.com"), "the execution used the free Groq endpoint");

const afterFirst = await request("/api/business/ai-budget");
assert(afterFirst.payload.budget.used.tokens === 120, "the provider-reported tokens reach the budget ledger");
assert(afterFirst.payload.budget.used.requests === 1, "the request count reaches the budget ledger");
assert(
  afterFirst.payload.budget.agents.find((agent) => agent.key === "assistant").usedTokens === 120,
  "the usage is attributed to the assistant",
);
const usageRows = await liveDb
  .prepare("SELECT provider, total_tokens FROM ai_usage WHERE business_id = ? ORDER BY created_at DESC")
  .bind(live.businessId)
  .all();
assert(usageRows.results[0]?.provider === "groq", "the stored usage row names the actual provider");
assert(Number(usageRows.results[0]?.total_tokens) === 120, "the stored usage row keeps the token count");

const cacheTask = await request(`/api/business/agents/assistant/tasks`, {
  method: "POST",
  body: { prompt: "Draft a short checklist for a discovery meeting." },
  csrf: true,
});
assert(cacheTask.status === 201, "an identical task still returns a result");
assert(cacheTask.payload.usage.totalTokens === 0, "an identical task spends no tokens");
assert(provider.calls.length === 1, "an identical task makes no second provider call");
const afterCache = await request("/api/business/ai-budget");
assert(afterCache.payload.budget.cacheHits === 1, "the reused answer is visible in the budget");
assert(afterCache.payload.budget.used.tokens === 120, "a cached answer does not increase token usage");

const lowered = await request("/api/business/ai-budget", {
  method: "PUT",
  csrf: true,
  body: {
    agents: [
      { key: "assistant", dailyTokenLimit: 100, dailyRequestLimit: 10, priority: "normal" },
    ],
  },
});
assert(lowered.status === 200, "the owner can lower one agent budget");
const blockedTask = await request(`/api/business/agents/assistant/tasks`, {
  method: "POST",
  body: { prompt: "Prepare a different customer follow-up." },
  csrf: true,
});
assert(blockedTask.status === 202, "the lowered agent budget queues new work instead of running it");
assert(provider.calls.length === 1, "a refused task makes no provider call");
assert(blockedTask.payload.queued === true, "the refused task is queued, not failed");
assert(
  ["AI_BUDGET_RESERVED", "AI_BUDGET_EXHAUSTED"].includes(blockedTask.payload.error.code),
  "the queue names the exhausted agent budget",
);
const queuedTaskId = blockedTask.payload.taskId;
const queuedRow = await liveDb
  .prepare("SELECT status, approval_json FROM tasks WHERE business_id = ? AND id = ?")
  .bind(live.businessId, queuedTaskId)
  .first();
assert(queuedRow?.status === "queued", "the held task is stored as queued");
const queuedHold = JSON.parse(queuedRow.approval_json || "{}");
assert(queuedHold.queued === true && queuedHold.retryAt, "the held task stores its reset time");
const resumeJob = await liveDb
  .prepare("SELECT kind, status FROM background_jobs WHERE business_id = ? AND kind = 'ai.task_resume'")
  .bind(live.businessId)
  .all();
assert(resumeJob.results.length === 1 && resumeJob.results[0].status === "queued", "one bounded resume job is scheduled");

await request("/api/business/ai-budget", {
  method: "PUT",
  csrf: true,
  body: {
    agents: [
      { key: "assistant", dailyTokenLimit: 35000, dailyRequestLimit: 175, priority: "high" },
    ],
  },
});
const resumed = await request(`/api/business/tasks/${queuedTaskId}/resume`, {
  method: "POST",
  csrf: true,
});
assert(resumed.status === 201, "a queued task resumes after the cap is raised");
assert(resumed.payload.task.id === queuedTaskId, "the resumed task keeps its original id");
assert(resumed.payload.task.status === "completed", "the resumed task completes on the same row");
assert(provider.calls.length === 2, "the resumed task makes exactly one new provider call");

provider.mode = "rate";
const rateTask = await request(`/api/business/agents/research/tasks`, {
  method: "POST",
  body: { prompt: "Summarise the latest customer note." },
  csrf: true,
});
assert(rateTask.status === 202, "a Groq 429 queues the task instead of failing it");
assert(rateTask.payload.error.code === "AI_PROVIDER_RATE_LIMITED", "the provider rate-limit code is preserved");
assert(provider.calls.length === 3, "a 429 is not retried even when retries are enabled");
assert(rateTask.payload.queued === true, "a rate-limited task is queued");
assert(rateTask.payload.error.retryAt, "the provider reset time is shown");
const rateRow = await liveDb
  .prepare("SELECT status FROM tasks WHERE business_id = ? AND id = ?")
  .bind(live.businessId, rateTask.payload.taskId)
  .first();
assert(rateRow?.status === "queued", "a rate-limited task is preserved as queued");
assert(
  provider.calls.every((call) => call.url === "https://api.groq.com/openai/v1/chat/completions"),
  "every provider call in this run is the free Groq endpoint",
);

/* The automatic holds are bounded. A fourth capacity refusal must keep the
   same task queued for an explicit owner resume, not fail it or loop. */
provider.mode = "ok";
const holdTenant = seedBusiness(liveDb, "hold");
await saveBudgetSettings({
  platformStore: new PlatformStore(liveDb),
  businessId: holdTenant.businessId,
  userId: holdTenant.userId,
  input: {
    agents: [{ key: "assistant", dailyTokenLimit: 100, dailyRequestLimit: 10, priority: "normal" }],
  },
});
const holdToken = "hold-session-token-2026";
const holdCsrf = "hold-csrf-token-2026";
await liveDb
  .prepare(
    `INSERT INTO sessions
       (token_hash, user_id, active_business_id, csrf_token, created_at, expires_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  )
  .bind(
    await sha256(holdToken),
    holdTenant.userId,
    holdTenant.businessId,
    holdCsrf,
    liveNow,
    expiresAt,
    liveNow,
  )
  .run();
async function holdRequest(path, body = null) {
  const headers = new Headers({ cookie: `__Host-avenoris_session=${holdToken}` });
  if (body) headers.set("content-type", "application/json");
  headers.set("origin", origin);
  headers.set("x-csrf-token", holdCsrf);
  const response = await worker.fetch(
    new Request(origin + path, {
      method: "POST",
      headers,
      ...(body ? { body: JSON.stringify(body) } : {}),
    }),
    env,
    { waitUntil() {}, passThroughOnException() {} },
  );
  return { status: response.status, payload: await response.json().catch(() => null) };
}
const callsBeforeHold = provider.calls.length;
const heldTask = await holdRequest("/api/business/agents/assistant/tasks", {
  prompt: "Prepare a held follow-up for the first customer.",
});
assert(heldTask.status === 202 && heldTask.payload.queued === true, "the hold test task starts queued");
const heldTaskId = heldTask.payload.taskId;
let lastHold = null;
for (let attempt = 1; attempt <= 3; attempt += 1) {
  lastHold = await holdRequest(`/api/business/tasks/${heldTaskId}/resume`);
  const row = await liveDb
    .prepare("SELECT status, approval_json FROM tasks WHERE business_id = ? AND id = ?")
    .bind(holdTenant.businessId, heldTaskId)
    .first();
  assert(row?.status === "queued", `hold attempt ${attempt} keeps the task queued`);
  const approval = JSON.parse(row.approval_json || "{}");
  assert(Number(approval.queueCount) === attempt + 1, `hold attempt ${attempt} records the bounded count`);
}
const finalHoldRow = await liveDb
  .prepare("SELECT status, approval_json FROM tasks WHERE business_id = ? AND id = ?")
  .bind(holdTenant.businessId, heldTaskId)
  .first();
const finalHold = JSON.parse(finalHoldRow.approval_json || "{}");
assert(finalHold.manualResumeRequired === true, "the task asks for a manual resume after the bounded holds");
assert(lastHold?.payload?.taskId === heldTaskId, "the held task keeps its id across every resume");
assert(provider.calls.length === callsBeforeHold, "bounded holds never reach the provider");
const holdJobs = await liveDb
  .prepare("SELECT id FROM background_jobs WHERE business_id = ? AND kind = 'ai.task_resume'")
  .bind(holdTenant.businessId)
  .all();
assert(holdJobs.results.length === 3, "only three automatic resume jobs are scheduled");

/* A ledger write failure fails closed: no provider call and a queued task. */
const callsBeforeLedgerFailure = provider.calls.length;
const realPrepare = liveDb.prepare.bind(liveDb);
liveDb.prepare = (sql) => {
  if (/INSERT INTO ai_budget_ledger/i.test(String(sql))) {
    throw new Error("simulated ledger outage");
  }
  return realPrepare(sql);
};
let ledgerFailure = null;
try {
  ledgerFailure = await request(`/api/business/agents/assistant/tasks`, {
    method: "POST",
    body: { prompt: "A unique ledger outage probe for the assistant." },
    csrf: true,
  });
} finally {
  liveDb.prepare = realPrepare;
}
assert(ledgerFailure.status === 202, "a ledger outage queues the task instead of executing it");
assert(
  ledgerFailure.payload.error.code === "AI_BUDGET_UNAVAILABLE",
  "a ledger outage is reported as an unavailable budget",
);
assert(ledgerFailure.payload.queued === true, "the ledger-outage task keeps its row");
assert(
  provider.calls.length === callsBeforeLedgerFailure,
  "a ledger outage makes no provider call",
);

const finalBudget = await request("/api/business/ai-budget");
assert(finalBudget.payload.budget.queuedTasks >= 1, "the dashboard can see queued tasks");
assert(finalBudget.payload.budget.recentBlocks.length >= 1, "the dashboard can see recent budget blocks");
assert(finalBudget.payload.budget.warnings.every((warning) => warning.percent >= 70), "only real threshold crossings are shown");

console.log(
  `\nAI budget checks passed: ${passed} assertions. No real provider was called.`,
);
