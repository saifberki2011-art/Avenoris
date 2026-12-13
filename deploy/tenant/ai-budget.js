/* Free-provider AI budgets.

   The seven agents run on the Groq free plan. Groq publishes one allowance per
   organization and model, so a per-agent counter is not enough: every request
   must pass one combined gate, one agent gate and one monthly gate. The
   enforcement row is inserted by a single conditional INSERT, which makes the
   check atomic under concurrency.

   Groq's daily request bucket refills continuously. The account probe on
   2026-12-12 returned `x-ratelimit-limit-requests: 1000` and a reset of
   `1m26.4s` for one consumed request (86,400 / 1,000), so this module uses a
   rolling 24-hour window instead of an assumed midnight reset. A fixed UTC day
   could either over-count or under-count against the provider.

   Only free provider work is budgeted here. The dashboard chat is a separate
   Claude role and is never admitted through this ledger. */

export const GROQ_FREE_PLAN = Object.freeze({
  provider: "groq",
  label: "Groq Cloud free plan",
  model: "openai/gpt-oss-20b",
  requestsPerMinute: 30,
  requestsPerDay: 1000,
  tokensPerMinute: 8000,
  tokensPerDay: 200000,
  verifiedAt: "2026-12-12",
  source: "https://console.groq.com/docs/rate-limits",
  accountProbe:
    "A real one-token request returned x-ratelimit-limit-requests=1000, x-ratelimit-limit-tokens=8000 and a 1m26.4s request reset.",
  note:
    "Groq applies the allowance to the whole organization, not to each key. Cached tokens do not count toward its limits.",
});

/* 30% of the provider allowance is deliberately left unused. The margin
   absorbs provider-side retries, failed calls that still consume tokens,
   measurement gaps, another tool using the same organization and the growth
   from five customers to a larger workspace. 70% of 200,000 tokens is 140,000;
   70% of 1,000 requests is 700. */
export const SAFETY_FACTOR = 0.7;
export const DEFAULT_AI_BUDGET = Object.freeze({
  provider: "groq",
  enabled: true,
  dailyTokenLimit: Math.floor(GROQ_FREE_PLAN.tokensPerDay * SAFETY_FACTOR),
  dailyRequestLimit: Math.floor(GROQ_FREE_PLAN.requestsPerDay * SAFETY_FACTOR),
  minuteTokenLimit: Math.floor(GROQ_FREE_PLAN.tokensPerMinute * SAFETY_FACTOR),
  minuteRequestLimit: Math.floor(GROQ_FREE_PLAN.requestsPerMinute * SAFETY_FACTOR),
  monthlyTokenLimit: 3_600_000,
  monthlyRequestLimit: 18_000,
  warningPercent: 70,
  urgentReservePercent: 15,
});

export const WARNING_THRESHOLDS = Object.freeze([70, 85, 95]);

/* The split follows the owner's priority order. Assistant and Research carry
   the coordination and analysis load; Scheduling and Support leave more of
   their own allowance in the urgent reserve. The token and request columns
   each add up to the combined 140,000 tokens and 700 requests. */
export const DEFAULT_AGENT_BUDGETS = Object.freeze([
  {
    key: "assistant",
    label: "Assistant",
    dailyTokenLimit: 35000,
    dailyRequestLimit: 175,
    priority: "high",
    reason: "Coordinates work, explains results and chooses the next specialist.",
  },
  {
    key: "research",
    label: "Research",
    dailyTokenLimit: 28000,
    dailyRequestLimit: 140,
    priority: "high",
    reason: "Reads public sources and produces the evidence behind decisions.",
  },
  {
    key: "sales",
    label: "Sales",
    dailyTokenLimit: 21000,
    dailyRequestLimit: 105,
    priority: "high",
    reason: "Handles customer inquiries and prepares lead follow-up.",
  },
  {
    key: "operations",
    label: "Operations",
    dailyTokenLimit: 18000,
    dailyRequestLimit: 90,
    priority: "normal",
    reason: "Monitors automations and diagnoses failed runs.",
  },
  {
    key: "developer",
    label: "Developer",
    dailyTokenLimit: 17000,
    dailyRequestLimit: 85,
    priority: "normal",
    reason: "Performs technical analysis and bounded code assistance.",
  },
  {
    key: "support",
    label: "Support",
    dailyTokenLimit: 11000,
    dailyRequestLimit: 55,
    priority: "low",
    reason: "Drafts replies to routine customer questions.",
  },
  {
    key: "scheduling",
    label: "Scheduling",
    dailyTokenLimit: 10000,
    dailyRequestLimit: 50,
    priority: "low",
    reason: "Handles appointments and calendar preparation.",
  },
]);

const AGENT_KEYS = DEFAULT_AGENT_BUDGETS.map((agent) => agent.key);
const AGENT_LABELS = Object.fromEntries(
  DEFAULT_AGENT_BUDGETS.map((agent) => [agent.key, agent.label]),
);
const CUSTOM_AGENT_BUDGET = Object.freeze({
  dailyTokenLimit: 5000,
  dailyRequestLimit: 25,
  priority: "normal",
});

export const AI_AGENT_LIMITS = Object.freeze({
  maxOutputTokens: 320,
  maxOutputTokensCap: 512,
  maxContextChars: 2000,
  cacheTtlSeconds: 900,
  maxCacheTtlSeconds: 3600,
});
export const MAX_QUEUED_ATTEMPTS = 3;
const WINDOW_MS = 24 * 60 * 60 * 1000;
export const MINUTE_WINDOW_MS = 60 * 1000;

function number(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function iso(now) {
  return now instanceof Date ? now.toISOString() : new Date(now).toISOString();
}

function plusMinutes(now, minutes) {
  return new Date(new Date(now).getTime() + minutes * 60 * 1000).toISOString();
}

export function monthStart(now = new Date()) {
  const date = new Date(now);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1)).toISOString();
}

export function rollingWindowStart(now = new Date()) {
  return new Date(new Date(now).getTime() - WINDOW_MS).toISOString();
}

/* Return the first moment when this set of ledger rows leaves enough room for
   one more request. Rows expire one window after their own creation, so the
   answer is not "the oldest row" when several rows must expire together. */
export function nextCapacityAt(rows, {
  tokenLimit,
  requestLimit,
  estimatedTokens = 1,
  windowMs = WINDOW_MS,
  now = new Date(),
} = {}) {
  const at = new Date(now).getTime();
  const list = (rows || [])
    .map((row) => ({
      expiresAt: new Date(row.created_at).getTime() + windowMs,
      tokens: Math.max(0, number(row.tokens, 0)),
    }))
    .filter((row) => Number.isFinite(row.expiresAt) && row.expiresAt > at)
    .sort((left, right) => left.expiresAt - right.expiresAt);
  let usedTokens = list.reduce((sum, row) => sum + row.tokens, 0);
  let usedRequests = list.length;
  if (usedTokens + estimatedTokens <= tokenLimit && usedRequests + 1 <= requestLimit) {
    return new Date(at).toISOString();
  }
  for (let index = 0; index < list.length; ) {
    const expiresAt = list[index].expiresAt;
    while (index < list.length && list[index].expiresAt === expiresAt) {
      usedTokens -= list[index].tokens;
      usedRequests -= 1;
      index += 1;
    }
    if (usedTokens + estimatedTokens <= tokenLimit && usedRequests + 1 <= requestLimit) {
      return new Date(Math.max(at, expiresAt)).toISOString();
    }
  }
  return new Date(at + windowMs).toISOString();
}

function priorityOf(value) {
  return ["high", "normal", "low"].includes(value) ? value : "normal";
}

function effectiveDailyLimit(limit, reservePercent, urgent) {
  if (urgent) return Math.max(0, Math.floor(limit));
  const keep = Math.max(0, Math.min(90, number(reservePercent, 0)));
  return Math.max(0, Math.floor((limit * (100 - keep)) / 100));
}

function agentDefault(key) {
  const found = DEFAULT_AGENT_BUDGETS.find((agent) => agent.key === key);
  if (found) return found;
  return {
    key,
    label: AGENT_LABELS[key] || String(key || "Agent"),
    ...CUSTOM_AGENT_BUDGET,
    reason: "Custom workspace agent.",
    custom: true,
  };
}

export function defaultAgentBudget(key) {
  const found = DEFAULT_AGENT_BUDGETS.find((agent) => agent.key === key);
  return found
    ? { ...found }
    : {
        key,
        label: AGENT_LABELS[key] || String(key || "Agent"),
        dailyTokenLimit: CUSTOM_AGENT_BUDGET.dailyTokenLimit,
        dailyRequestLimit: CUSTOM_AGENT_BUDGET.dailyRequestLimit,
        priority: CUSTOM_AGENT_BUDGET.priority,
        reason: "Custom workspace agent.",
        custom: true,
      };
}

function settingsView(row) {
  if (!row) {
    return {
      provider: DEFAULT_AI_BUDGET.provider,
      enabled: true,
      dailyTokenLimit: DEFAULT_AI_BUDGET.dailyTokenLimit,
      dailyRequestLimit: DEFAULT_AI_BUDGET.dailyRequestLimit,
      minuteTokenLimit: DEFAULT_AI_BUDGET.minuteTokenLimit,
      minuteRequestLimit: DEFAULT_AI_BUDGET.minuteRequestLimit,
      monthlyTokenLimit: DEFAULT_AI_BUDGET.monthlyTokenLimit,
      monthlyRequestLimit: DEFAULT_AI_BUDGET.monthlyRequestLimit,
      warningPercent: DEFAULT_AI_BUDGET.warningPercent,
      urgentReservePercent: DEFAULT_AI_BUDGET.urgentReservePercent,
      updatedAt: null,
      isDefault: true,
    };
  }
  return {
    provider: row.provider || DEFAULT_AI_BUDGET.provider,
    enabled: Number(row.enabled) !== 0,
    dailyTokenLimit: number(row.daily_token_limit, DEFAULT_AI_BUDGET.dailyTokenLimit),
    dailyRequestLimit: number(row.daily_request_limit, DEFAULT_AI_BUDGET.dailyRequestLimit),
    minuteTokenLimit: number(row.minute_token_limit, DEFAULT_AI_BUDGET.minuteTokenLimit),
    minuteRequestLimit: number(row.minute_request_limit, DEFAULT_AI_BUDGET.minuteRequestLimit),
    monthlyTokenLimit: number(row.monthly_token_limit, DEFAULT_AI_BUDGET.monthlyTokenLimit),
    monthlyRequestLimit: number(
      row.monthly_request_limit,
      DEFAULT_AI_BUDGET.monthlyRequestLimit,
    ),
    warningPercent: number(row.warning_percent, DEFAULT_AI_BUDGET.warningPercent),
    urgentReservePercent: number(
      row.urgent_reserve_percent,
      DEFAULT_AI_BUDGET.urgentReservePercent,
    ),
    updatedAt: row.updated_at || null,
    isDefault: false,
  };
}

function percent(used, limit) {
  if (!Number.isFinite(limit) || limit <= 0) return 0;
  return Math.round((used / limit) * 1000) / 10;
}

function thresholdFor(value) {
  let hit = null;
  for (const threshold of WARNING_THRESHOLDS) {
    if (value >= threshold) hit = threshold;
  }
  return hit;
}

export async function budgetSettings(platformStore, businessId) {
  const [row, agentRows] = await Promise.all([
    platformStore.first(
      "SELECT * FROM ai_budget_settings WHERE business_id = ? LIMIT 1",
      businessId,
    ),
    platformStore.all(
      "SELECT * FROM ai_agent_budgets WHERE business_id = ? ORDER BY agent_key ASC",
      businessId,
    ),
  ]);
  const settings = settingsView(row);
  const stored = new Map(agentRows.map((agent) => [agent.agent_key, agent]));
  const keys = [...new Set([...AGENT_KEYS, ...stored.keys()])];
  const agents = keys.map((key) => {
    const fallback = agentDefault(key);
    const value = stored.get(key);
    return {
      key,
      label: fallback.label,
      reason: fallback.reason,
      custom: Boolean(fallback.custom),
      dailyTokenLimit: value
        ? number(value.daily_token_limit, fallback.dailyTokenLimit)
        : fallback.dailyTokenLimit,
      dailyRequestLimit: value
        ? number(value.daily_request_limit, fallback.dailyRequestLimit)
        : fallback.dailyRequestLimit,
      priority: priorityOf(value?.priority || fallback.priority),
      stored: Boolean(value),
    };
  });
  return { ...settings, agents };
}

function agentBudgetFrom(settings, agentKey) {
  return (
    settings.agents.find((agent) => agent.key === agentKey) ||
    defaultAgentBudget(agentKey)
  );
}

async function usageRows(
  platformStore,
  businessId,
  provider,
  windowStartIso,
  monthStartIso,
  minuteStartIso,
) {
  const [minuteRow, windowRows, monthRow, cacheRow, blockedRow] = await Promise.all([
    platformStore.first(
      `SELECT COUNT(*) AS requests,
              COALESCE(SUM(COALESCE(actual_tokens, estimated_tokens)), 0) AS tokens
         FROM ai_budget_ledger
        WHERE business_id = ? AND provider = ? AND created_at >= ?`,
      businessId,
      provider,
      minuteStartIso,
    ),
    platformStore.all(
      `SELECT agent_key, COUNT(*) AS requests,
              COALESCE(SUM(COALESCE(actual_tokens, estimated_tokens)), 0) AS tokens
         FROM ai_budget_ledger
        WHERE business_id = ? AND provider = ? AND created_at >= ?
        GROUP BY agent_key`,
      businessId,
      provider,
      windowStartIso,
    ),
    platformStore.first(
      `SELECT COUNT(*) AS requests,
              COALESCE(SUM(COALESCE(actual_tokens, estimated_tokens)), 0) AS tokens
         FROM ai_budget_ledger
        WHERE business_id = ? AND provider = ? AND created_at >= ?`,
      businessId,
      provider,
      monthStartIso,
    ),
    platformStore.first(
      `SELECT COUNT(*) AS hits, COALESCE(SUM(1), 0) AS events
         FROM ai_budget_events
        WHERE business_id = ? AND kind = 'cache_hit' AND created_at >= ?`,
      businessId,
      windowStartIso,
    ),
    platformStore.first(
      `SELECT COUNT(*) AS count FROM ai_budget_events
        WHERE business_id = ? AND kind = 'blocked' AND created_at >= ?`,
      businessId,
      windowStartIso,
    ),
  ]);
  const byAgent = new Map();
  let requests = 0;
  let tokens = 0;
  for (const row of windowRows) {
    const item = {
      requests: number(row.requests, 0),
      tokens: number(row.tokens, 0),
    };
    byAgent.set(row.agent_key, item);
    requests += item.requests;
    tokens += item.tokens;
  }
  return {
    window: { requests, tokens, byAgent },
    minute: {
      requests: number(minuteRow?.requests, 0),
      tokens: number(minuteRow?.tokens, 0),
    },
    month: {
      requests: number(monthRow?.requests, 0),
      tokens: number(monthRow?.tokens, 0),
    },
    cacheHits: number(cacheRow?.hits, 0),
    blocked: number(blockedRow?.count, 0),
  };
}

function warningList(items) {
  const warnings = [];
  for (const item of items) {
    for (const dimension of ["tokens", "requests"]) {
      const value = percent(item[dimension], item[`${dimension}Limit`]);
      const threshold = thresholdFor(value);
      if (threshold === null) continue;
      warnings.push({
        scope: item.scope,
        agentKey: item.agentKey || null,
        dimension,
        percent: value,
        threshold,
        severity: threshold >= 95 ? "critical" : threshold >= 85 ? "high" : "warning",
        message:
          threshold >= 95
            ? `${item.label} reached ${value}% of its ${dimension} budget. New work stops at 100%.`
            : `${item.label} passed ${threshold}% of its ${dimension} budget.`,
      });
    }
  }
  return warnings;
}

export async function budgetSnapshot(platformStore, businessId, now = new Date()) {
  const settings = await budgetSettings(platformStore, businessId);
  const windowStart = rollingWindowStart(now);
  const monthFrom = monthStart(now);
  const minuteStart = new Date(new Date(now).getTime() - MINUTE_WINDOW_MS).toISOString();
  const usage = await usageRows(
    platformStore,
    businessId,
    settings.provider,
    windowStart,
    monthFrom,
    minuteStart,
  );
  const [queued, recentRows, recentBlocks] = await Promise.all([
    platformStore.first(
      "SELECT COUNT(*) AS count FROM tasks WHERE business_id = ? AND status = 'queued'",
      businessId,
    ),
    platformStore.all(
      `SELECT agent_key, created_at,
              COALESCE(actual_tokens, estimated_tokens) AS tokens
         FROM ai_budget_ledger
        WHERE business_id = ? AND provider = ? AND created_at >= ?
        ORDER BY created_at ASC`,
      businessId,
      settings.provider,
      windowStart,
    ),
    platformStore.all(
      `SELECT agent_key, code, detail_json, created_at FROM ai_budget_events
        WHERE business_id = ? AND kind = 'blocked'
        ORDER BY created_at DESC LIMIT 5`,
      businessId,
    ),
  ]);
  const minuteRows = recentRows.filter((row) => row.created_at >= minuteStart);
  const routineTokenCap = effectiveDailyLimit(
    settings.dailyTokenLimit,
    settings.urgentReservePercent,
    false,
  );
  const routineRequestCap = effectiveDailyLimit(
    settings.dailyRequestLimit,
    settings.urgentReservePercent,
    false,
  );
  const dailyFull =
    usage.window.tokens >= settings.dailyTokenLimit ||
    usage.window.requests >= settings.dailyRequestLimit;
  const routineFull =
    usage.window.tokens >= routineTokenCap || usage.window.requests >= routineRequestCap;
  const minuteFull =
    usage.minute.tokens >= settings.minuteTokenLimit ||
    usage.minute.requests >= settings.minuteRequestLimit;
  const agents = settings.agents.map((agent) => {
    const used = usage.window.byAgent.get(agent.key) || { requests: 0, tokens: 0 };
    const rows = recentRows.filter((row) => row.agent_key === agent.key);
    const agentRoutineTokenCap = effectiveDailyLimit(
      agent.dailyTokenLimit,
      settings.urgentReservePercent,
      false,
    );
    const agentRoutineRequestCap = effectiveDailyLimit(
      agent.dailyRequestLimit,
      settings.urgentReservePercent,
      false,
    );
    const agentFull =
      used.tokens >= agent.dailyTokenLimit || used.requests >= agent.dailyRequestLimit;
    const agentRoutineFull =
      used.tokens >= agentRoutineTokenCap || used.requests >= agentRoutineRequestCap;
    return {
      ...agent,
      usedTokens: used.tokens,
      usedRequests: used.requests,
      remainingTokens: Math.max(0, agent.dailyTokenLimit - used.tokens),
      remainingRequests: Math.max(0, agent.dailyRequestLimit - used.requests),
      tokenPercent: percent(used.tokens, agent.dailyTokenLimit),
      requestPercent: percent(used.requests, agent.dailyRequestLimit),
      nextReleaseAt: agentFull
        ? nextCapacityAt(rows, {
            tokenLimit: agent.dailyTokenLimit,
            requestLimit: agent.dailyRequestLimit,
            now,
          })
        : null,
      nextRoutineReleaseAt: agentRoutineFull
        ? nextCapacityAt(rows, {
            tokenLimit: agentRoutineTokenCap,
            requestLimit: agentRoutineRequestCap,
            now,
          })
        : null,
    };
  });
  const tokenPercent = percent(usage.window.tokens, settings.dailyTokenLimit);
  const requestPercent = percent(usage.window.requests, settings.dailyRequestLimit);
  const monthlyTokenPercent = percent(usage.month.tokens, settings.monthlyTokenLimit);
  const monthlyRequestPercent = percent(usage.month.requests, settings.monthlyRequestLimit);
  const nextReleaseAt = dailyFull
    ? nextCapacityAt(recentRows, {
        tokenLimit: settings.dailyTokenLimit,
        requestLimit: settings.dailyRequestLimit,
        now,
      })
    : null;
  const nextRoutineReleaseAt = routineFull
    ? nextCapacityAt(recentRows, {
        tokenLimit: routineTokenCap,
        requestLimit: routineRequestCap,
        now,
      })
    : null;
  const nextMinuteReleaseAt = minuteFull
    ? nextCapacityAt(minuteRows, {
        tokenLimit: settings.minuteTokenLimit,
        requestLimit: settings.minuteRequestLimit,
        windowMs: MINUTE_WINDOW_MS,
        now,
      })
    : null;
  const warnings = warningList(
    [
      {
        scope: "workspace",
        label: "All agents",
        tokens: usage.window.tokens,
        tokensLimit: settings.dailyTokenLimit,
        requests: usage.window.requests,
        requestsLimit: settings.dailyRequestLimit,
      },
      ...agents.map((agent) => ({
        scope: "agent",
        agentKey: agent.key,
        label: agent.label,
        tokens: agent.usedTokens,
        tokensLimit: agent.dailyTokenLimit,
        requests: agent.usedRequests,
        requestsLimit: agent.dailyRequestLimit,
      })),
    ],
  );
  return {
    provider: settings.provider,
    model: GROQ_FREE_PLAN.model,
    window: "rolling-24h",
    windowStart,
    monthStart: monthFrom,
    settings,
    agents,
    minute: {
      tokens: usage.minute.tokens,
      requests: usage.minute.requests,
      tokenPercent: percent(usage.minute.tokens, settings.minuteTokenLimit),
      requestPercent: percent(usage.minute.requests, settings.minuteRequestLimit),
      tokenLimit: settings.minuteTokenLimit,
      requestLimit: settings.minuteRequestLimit,
      remainingTokens: Math.max(0, settings.minuteTokenLimit - usage.minute.tokens),
      remainingRequests: Math.max(0, settings.minuteRequestLimit - usage.minute.requests),
      nextReleaseAt: nextMinuteReleaseAt,
    },
    used: {
      tokens: usage.window.tokens,
      requests: usage.window.requests,
      tokenPercent,
      requestPercent,
    },
    remaining: {
      tokens: Math.max(0, settings.dailyTokenLimit - usage.window.tokens),
      requests: Math.max(0, settings.dailyRequestLimit - usage.window.requests),
      tokenPercent: Math.max(0, Math.round((100 - tokenPercent) * 10) / 10),
      requestPercent: Math.max(0, Math.round((100 - requestPercent) * 10) / 10),
    },
    month: {
      tokens: usage.month.tokens,
      requests: usage.month.requests,
      tokenPercent: monthlyTokenPercent,
      requestPercent: monthlyRequestPercent,
      remainingTokens: Math.max(0, settings.monthlyTokenLimit - usage.month.tokens),
      remainingRequests: Math.max(0, settings.monthlyRequestLimit - usage.month.requests),
    },
    cacheHits: usage.cacheHits,
    blocked: usage.blocked,
    queuedTasks: number(queued?.count, 0),
    recentBlocks: recentBlocks.map((row) => ({
      agentKey: row.agent_key,
      code: row.code,
      detail: safeJson(row.detail_json),
      createdAt: row.created_at,
    })),
    warnings,
    warningLevel: warnings.some((warning) => warning.severity === "critical")
      ? "critical"
      : warnings.some((warning) => warning.severity === "high")
        ? "high"
        : warnings.length
          ? "warning"
          : "ok",
    nextWindowReleaseAt: nextReleaseAt,
    nextRoutineReleaseAt,
    nextMonthStart: new Date(
      Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth() + 1, 1),
    ).toISOString(),
    providerLimits: GROQ_FREE_PLAN,
    safetyFactor: SAFETY_FACTOR,
    source: GROQ_FREE_PLAN.source,
    checkedAt: GROQ_FREE_PLAN.verifiedAt,
  };
}

export function estimateAgentRequestTokens({
  systemPrompt = "",
  prompt = "",
  context = "",
  maxOutputTokens = AI_AGENT_LIMITS.maxOutputTokens,
}) {
  const characters =
    String(systemPrompt).length + String(prompt).length + String(context).length;
  return Math.max(
    128,
    Math.ceil(characters / 4) + Math.max(1, number(maxOutputTokens, AI_AGENT_LIMITS.maxOutputTokens)),
  );
}

async function insertLedger(platformStore, {
  businessId,
  agentKey,
  provider,
  model,
  estimatedTokens,
  now,
}) {
  const id = crypto.randomUUID();
  await platformStore.run(
    `INSERT INTO ai_budget_ledger
       (id, business_id, agent_key, provider, model, estimated_tokens, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'reserved', ?)`,
    id,
    businessId,
    agentKey,
    provider,
    model,
    estimatedTokens,
    now,
  );
  return id;
}

export async function admitAgentRequest({
  platformStore,
  businessId,
  agentKey,
  provider,
  model,
  estimatedTokens,
  priority = "normal",
  now = new Date(),
}) {
  const settings = await budgetSettings(platformStore, businessId);
  if (settings.provider !== provider) {
    /* A different free provider has its own allowance. It is never charged to
       the Groq ledger, and the agent gate is not silently bypassed. */
    return {
      allowed: true,
      ledgerId: null,
      estimatedTokens,
      settings,
      agentBudget: agentBudgetFrom(settings, agentKey),
      otherProvider: true,
    };
  }
  const agentBudget = agentBudgetFrom(settings, agentKey);
  const at = iso(now);
  const urgent = String(priority || "").toLowerCase() === "urgent";
  const windowStart = rollingWindowStart(now);
  const monthFrom = monthStart(now);
  const minuteStart = new Date(new Date(now).getTime() - MINUTE_WINDOW_MS).toISOString();
  const minuteTokenCap = settings.enabled
    ? settings.minuteTokenLimit
    : Number.MAX_SAFE_INTEGER;
  const minuteRequestCap = settings.enabled
    ? settings.minuteRequestLimit
    : Number.MAX_SAFE_INTEGER;
  const combinedTokenCap = settings.enabled
    ? effectiveDailyLimit(settings.dailyTokenLimit, settings.urgentReservePercent, urgent)
    : Number.MAX_SAFE_INTEGER;
  const combinedRequestCap = settings.enabled
    ? effectiveDailyLimit(settings.dailyRequestLimit, settings.urgentReservePercent, urgent)
    : Number.MAX_SAFE_INTEGER;
  const agentTokenCap = settings.enabled
    ? effectiveDailyLimit(agentBudget.dailyTokenLimit, settings.urgentReservePercent, urgent)
    : Number.MAX_SAFE_INTEGER;
  const agentRequestCap = settings.enabled
    ? effectiveDailyLimit(agentBudget.dailyRequestLimit, settings.urgentReservePercent, urgent)
    : Number.MAX_SAFE_INTEGER;
  /* Groq applies one allowance to the whole organization, not to each
     workspace. A global gate stops two businesses from spending the same
     daily bucket twice. Other providers keep their own allowance. */
  const sharedProvider = provider === "groq" ? "groq" : "__no_shared_allowance__";
  const sharedRequestCap =
    provider === "groq"
      ? Math.floor(GROQ_FREE_PLAN.requestsPerDay * SAFETY_FACTOR)
      : Number.MAX_SAFE_INTEGER;
  const sharedTokenCap =
    provider === "groq"
      ? Math.floor(GROQ_FREE_PLAN.tokensPerDay * SAFETY_FACTOR)
      : Number.MAX_SAFE_INTEGER;
  if (!settings.enabled) {
    if (provider === "groq") {
      const shared = await platformStore.first(
        `SELECT COUNT(*) AS requests,
                COALESCE(SUM(COALESCE(actual_tokens, estimated_tokens)), 0) AS tokens,
                MIN(created_at) AS oldest
           FROM ai_budget_ledger
          WHERE provider = ? AND created_at >= ?`,
        provider,
        windowStart,
      );
      if (
        Number(shared?.requests || 0) >= sharedRequestCap ||
        Number(shared?.tokens || 0) + estimatedTokens > sharedTokenCap
      ) {
        const oldest = Date.parse(shared?.oldest || "");
        return {
          allowed: false,
          ledgerId: null,
          estimatedTokens,
          settings,
          agentBudget,
          code: "AI_BUDGET_EXHAUSTED",
          message:
            "The shared Groq free allowance is used by all Avenoris workspaces. Wait for the rolling 24-hour window to release capacity.",
          retryAt: Number.isFinite(oldest)
            ? new Date(oldest + 24 * 60 * 60 * 1000).toISOString()
            : plusMinutes(now, 60),
        };
      }
    }
    const id = await insertLedger(platformStore, {
      businessId,
      agentKey,
      provider,
      model,
      estimatedTokens,
      now: at,
    });
    return { allowed: true, ledgerId: id, estimatedTokens, settings, agentBudget };
  }
  const id = crypto.randomUUID();
  const result = await platformStore.run(
    `INSERT INTO ai_budget_ledger
       (id, business_id, agent_key, provider, model, estimated_tokens, status, created_at)
     SELECT ?, ?, ?, ?, ?, ?, 'reserved', ?
     WHERE
       (SELECT COUNT(*) FROM ai_budget_ledger
         WHERE business_id = ? AND provider = ? AND created_at >= ?) < ?
       AND (SELECT COALESCE(SUM(COALESCE(actual_tokens, estimated_tokens)), 0)
              FROM ai_budget_ledger
             WHERE business_id = ? AND provider = ? AND created_at >= ?) + ? <= ?
       AND (SELECT COUNT(*) FROM ai_budget_ledger
             WHERE business_id = ? AND provider = ? AND created_at >= ?) < ?
       AND (SELECT COALESCE(SUM(COALESCE(actual_tokens, estimated_tokens)), 0)
              FROM ai_budget_ledger
             WHERE business_id = ? AND provider = ? AND created_at >= ?) + ? <= ?
       AND (SELECT COUNT(*) FROM ai_budget_ledger
             WHERE business_id = ? AND provider = ? AND agent_key = ? AND created_at >= ?) < ?
       AND (SELECT COALESCE(SUM(COALESCE(actual_tokens, estimated_tokens)), 0)
              FROM ai_budget_ledger
             WHERE business_id = ? AND provider = ? AND agent_key = ? AND created_at >= ?) + ? <= ?
       AND (SELECT COUNT(*) FROM ai_budget_ledger
             WHERE business_id = ? AND provider = ? AND created_at >= ?) < ?
       AND (SELECT COALESCE(SUM(COALESCE(actual_tokens, estimated_tokens)), 0)
              FROM ai_budget_ledger
             WHERE business_id = ? AND provider = ? AND created_at >= ?) + ? <= ?
       AND (SELECT COUNT(*) FROM ai_budget_ledger
             WHERE provider = ? AND created_at >= ?) < ?
       AND (SELECT COALESCE(SUM(COALESCE(actual_tokens, estimated_tokens)), 0)
              FROM ai_budget_ledger
             WHERE provider = ? AND created_at >= ?) + ? <= ?`,
    id,
    businessId,
    agentKey,
    provider,
    model,
    estimatedTokens,
    at,
    businessId,
    provider,
    windowStart,
    combinedRequestCap,
    businessId,
    provider,
    windowStart,
    estimatedTokens,
    combinedTokenCap,
    businessId,
    provider,
    minuteStart,
    minuteRequestCap,
    businessId,
    provider,
    minuteStart,
    estimatedTokens,
    minuteTokenCap,
    businessId,
    provider,
    agentKey,
    windowStart,
    agentRequestCap,
    businessId,
    provider,
    agentKey,
    windowStart,
    estimatedTokens,
    agentTokenCap,
    businessId,
    provider,
    monthFrom,
    settings.monthlyRequestLimit,
    businessId,
    provider,
    monthFrom,
    estimatedTokens,
    settings.monthlyTokenLimit,
    sharedProvider,
    windowStart,
    sharedRequestCap,
    sharedProvider,
    windowStart,
    estimatedTokens,
    sharedTokenCap,
  );
  const admitted = Number(result?.meta?.changes || 0) === 1;
  if (admitted) {
    return { allowed: true, ledgerId: id, estimatedTokens, settings, agentBudget };
  }
  const snapshot = await budgetSnapshot(platformStore, businessId, now);
  /* The atomic insert can fail because another workspace spent the shared
     Groq bucket while this tenant is still below its own cap. Report that
     release time, not a one-minute retry. */
  let sharedBlocked = false;
  let sharedRetryAt = null;
  if (provider === "groq") {
    const shared = await platformStore.first(
      `SELECT COUNT(*) AS requests,
              COALESCE(SUM(COALESCE(actual_tokens, estimated_tokens)), 0) AS tokens,
              MIN(created_at) AS oldest
         FROM ai_budget_ledger
        WHERE provider = ? AND created_at >= ?`,
      provider,
      windowStart,
    );
    sharedBlocked =
      Number(shared?.requests || 0) >= sharedRequestCap ||
      Number(shared?.tokens || 0) + estimatedTokens > sharedTokenCap;
    if (sharedBlocked) {
      const oldest = Date.parse(shared?.oldest || "");
      sharedRetryAt = Number.isFinite(oldest)
        ? new Date(oldest + 24 * 60 * 60 * 1000).toISOString()
        : plusMinutes(now, 60);
    }
  }
  const agentUsed = snapshot.agents.find((agent) => agent.key === agentKey) || {
    tokenPercent: 0,
    requestPercent: 0,
    usedTokens: 0,
    usedRequests: 0,
    dailyTokenLimit: agentBudget.dailyTokenLimit,
    dailyRequestLimit: agentBudget.dailyRequestLimit,
  };
  const recentRows = await platformStore.all(
    `SELECT agent_key, created_at,
            COALESCE(actual_tokens, estimated_tokens) AS tokens
       FROM ai_budget_ledger
      WHERE business_id = ? AND provider = ? AND created_at >= ?
      ORDER BY created_at ASC`,
    businessId,
    provider,
    windowStart,
  );
  const minuteRows = recentRows.filter((row) => row.created_at >= minuteStart);
  const agentRows = recentRows.filter((row) => row.agent_key === agentKey);
  const agentRoutineTokenCap = effectiveDailyLimit(
    agentBudget.dailyTokenLimit,
    settings.urgentReservePercent,
    false,
  );
  const agentRoutineRequestCap = effectiveDailyLimit(
    agentBudget.dailyRequestLimit,
    settings.urgentReservePercent,
    false,
  );
  const minuteBlocked =
    snapshot.minute.tokens + estimatedTokens > settings.minuteTokenLimit ||
    snapshot.minute.requests + 1 > settings.minuteRequestLimit;
  const dailyHardBlocked =
    snapshot.used.tokens + estimatedTokens > settings.dailyTokenLimit ||
    snapshot.used.requests + 1 > settings.dailyRequestLimit;
  const agentHardBlocked =
    agentUsed.usedTokens + estimatedTokens > agentBudget.dailyTokenLimit ||
    agentUsed.usedRequests + 1 > agentBudget.dailyRequestLimit;
  const monthlyBlocked =
    snapshot.month.tokens + estimatedTokens > settings.monthlyTokenLimit ||
    snapshot.month.requests + 1 > settings.monthlyRequestLimit;
  const dailyReserve =
    !urgent &&
    !dailyHardBlocked &&
    (snapshot.used.tokens + estimatedTokens > combinedTokenCap ||
      snapshot.used.requests + 1 > combinedRequestCap);
  const agentReserve =
    !urgent &&
    !agentHardBlocked &&
    (agentUsed.usedTokens + estimatedTokens > agentTokenCap ||
      agentUsed.usedRequests + 1 > agentRequestCap);
  const reserveReached = dailyReserve || agentReserve;
  const hardBlocked =
    minuteBlocked || dailyHardBlocked || agentHardBlocked || monthlyBlocked;
  const code = hardBlocked
    ? "AI_BUDGET_EXHAUSTED"
    : reserveReached
      ? "AI_BUDGET_RESERVED"
      : "AI_BUDGET_EXHAUSTED";
  const releases = [];
  if (minuteBlocked) {
    releases.push(
      nextCapacityAt(minuteRows, {
        tokenLimit: settings.minuteTokenLimit,
        requestLimit: settings.minuteRequestLimit,
        estimatedTokens,
        windowMs: MINUTE_WINDOW_MS,
        now,
      }),
    );
  }
  if (dailyHardBlocked || dailyReserve) {
    releases.push(
      nextCapacityAt(recentRows, {
        tokenLimit: dailyHardBlocked ? settings.dailyTokenLimit : combinedTokenCap,
        requestLimit: dailyHardBlocked ? settings.dailyRequestLimit : combinedRequestCap,
        estimatedTokens,
        now,
      }),
    );
  }
  if (agentHardBlocked || agentReserve) {
    releases.push(
      nextCapacityAt(agentRows, {
        tokenLimit: agentHardBlocked ? agentBudget.dailyTokenLimit : agentRoutineTokenCap,
        requestLimit: agentHardBlocked ? agentBudget.dailyRequestLimit : agentRoutineRequestCap,
        estimatedTokens,
        now,
      }),
    );
  }
  if (monthlyBlocked) releases.push(snapshot.nextMonthStart);
  const releaseTimes = releases
    .map((value) => Date.parse(value))
    .filter((value) => Number.isFinite(value));
  const latestRelease = releaseTimes.reduce(
    (latest, value) => Math.max(latest, value),
    0,
  );
  const computedRetryAt =
    latestRelease > new Date(now).getTime()
      ? new Date(latestRelease).toISOString()
      : plusMinutes(now, 1);
  const retryAt = sharedBlocked && sharedRetryAt ? sharedRetryAt : computedRetryAt;
  await recordBudgetEvent(platformStore, {
    businessId,
    agentKey,
    kind: "blocked",
    code,
    detail: {
      priority: priorityOf(priority),
      minuteBlocked,
      dailyHardBlocked,
      agentHardBlocked,
      monthlyBlocked,
      sharedBlocked,
      tokenPercent: snapshot.used.tokenPercent,
      requestPercent: snapshot.used.requestPercent,
      minuteTokenPercent: snapshot.minute.tokenPercent,
      minuteRequestPercent: snapshot.minute.requestPercent,
      agentTokenPercent: agentUsed.tokenPercent,
      agentRequestPercent: agentUsed.requestPercent,
      retryAt,
    },
    now,
  });
  return {
    allowed: false,
    code,
    message:
      code === "AI_BUDGET_RESERVED"
        ? `${agentBudget.label} has reached its routine daily allowance. The remaining ${settings.urgentReservePercent}% is held for urgent work until the rolling window frees capacity.`
        : sharedBlocked
          ? `The shared Groq free allowance is used by all Avenoris workspaces. The task is kept and can resume after ${retryAt}.`
          : minuteBlocked
            ? `The free provider minute budget is full. The task is kept and can resume after ${retryAt}.`
            : `The ${agentBudget.label} or workspace AI budget is exhausted. The task is kept and can resume after ${retryAt}.`,
    retryAt,
    estimatedTokens,
    settings,
    agentBudget,
    snapshot,
  };
}

export async function settleAgentRequest({
  platformStore,
  ledgerId,
  usage,
  status = "completed",
  estimatedTokens = 0,
  now = new Date(),
}) {
  if (!ledgerId) return null;
  const total =
    usage && Number.isFinite(Number(usage.totalTokens))
      ? Math.max(0, Math.round(Number(usage.totalTokens)))
      : null;
  const finalStatus = status === "completed" ? "completed" : "failed";
  /* A failed call keeps its request count but gives its token reservation back.
     Only a successful response without provider usage falls back to the
     estimate, and it is labelled as an estimate. */
  const actual =
    total !== null
      ? total
      : finalStatus === "completed"
        ? Math.max(0, Math.round(number(estimatedTokens, 0)))
        : 0;
  const source = total !== null ? "provider" : finalStatus === "completed" ? "estimated" : "released";
  await platformStore.run(
    `UPDATE ai_budget_ledger
        SET actual_tokens = ?, token_source = ?, status = ?, settled_at = ?
      WHERE id = ?`,
    actual,
    source,
    finalStatus,
    iso(now),
    ledgerId,
  );
  return { actualTokens: actual, source, status: finalStatus };
}

export async function recordBudgetEvent(platformStore, {
  businessId,
  agentKey = null,
  kind,
  code = null,
  detail = {},
  now = new Date(),
}) {
  await platformStore
    .run(
      `INSERT INTO ai_budget_events
         (id, business_id, agent_key, kind, code, detail_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      crypto.randomUUID(),
      businessId,
      agentKey,
      kind,
      code,
      JSON.stringify(detail || {}),
      iso(now),
    )
    .catch(() => null);
}

function safeJson(value) {
  try {
    return JSON.parse(value || "{}");
  } catch {
    return {};
  }
}

/* --------------------------------------------------------------- cache */

async function fingerprint({ agentKey, provider, model, systemPrompt, prompt, context }) {
  const input = [agentKey, provider, model, systemPrompt, prompt, context].join("\u0000");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export async function aiCacheKey(input) {
  return fingerprint(input);
}

export async function readCachedResult({
  platformStore,
  businessId,
  agentKey,
  cacheKey,
  now = new Date(),
}) {
  const row = await platformStore.first(
    `SELECT * FROM ai_result_cache
      WHERE business_id = ? AND agent_key = ? AND fingerprint = ? AND expires_at > ?
      LIMIT 1`,
    businessId,
    agentKey,
    cacheKey,
    iso(now),
  );
  if (!row) return null;
  await platformStore
    .run(
      "UPDATE ai_result_cache SET hit_count = hit_count + 1, last_hit_at = ? WHERE id = ?",
      iso(now),
      row.id,
    )
    .catch(() => null);
  await recordBudgetEvent(platformStore, {
    businessId,
    agentKey,
    kind: "cache_hit",
    code: "AI_CACHE_HIT",
    detail: { fingerprint: cacheKey.slice(0, 16), tokensSaved: number(row.tokens_saved, 0) },
    now,
  });
  return {
    output: row.output,
    provider: row.provider,
    model: row.model,
    tokensSaved: number(row.tokens_saved, 0),
    hitCount: number(row.hit_count, 0) + 1,
  };
}

export async function writeCachedResult({
  platformStore,
  businessId,
  agentKey,
  provider,
  model,
  cacheKey,
  output,
  tokensSaved = 0,
  now = new Date(),
  ttlSeconds = AI_AGENT_LIMITS.cacheTtlSeconds,
}) {
  if (!output || !(Number(ttlSeconds) > 0)) return null;
  const expiresAt = new Date(
    new Date(now).getTime() + Math.min(Number(ttlSeconds), AI_AGENT_LIMITS.maxCacheTtlSeconds) * 1000,
  ).toISOString();
  await platformStore
    .run(
      `INSERT INTO ai_result_cache
         (id, business_id, agent_key, provider, model, fingerprint, output, tokens_saved,
          created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(business_id, agent_key, fingerprint) DO UPDATE SET
         provider = excluded.provider,
         model = excluded.model,
         output = excluded.output,
         tokens_saved = excluded.tokens_saved,
         created_at = excluded.created_at,
         expires_at = excluded.expires_at`,
      crypto.randomUUID(),
      businessId,
      agentKey,
      provider,
      model,
      cacheKey,
      String(output).slice(0, 24000),
      Math.max(0, Math.round(number(tokensSaved, 0))),
      iso(now),
      expiresAt,
    )
    .catch(() => null);
  await platformStore
    .run(
      "DELETE FROM ai_result_cache WHERE business_id = ? AND expires_at <= ?",
      businessId,
      iso(now),
    )
    .catch(() => null);
  return { expiresAt };
}

/* --------------------------------------------------------------- settings */

function requiredInteger(value, field, min, max) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new BudgetError(
      "INVALID_BUDGET",
      `${field} must be a whole number from ${min} to ${max}.`,
    );
  }
  return parsed;
}

export class BudgetError extends Error {
  constructor(code, message, status = 400, detail = null) {
    super(message);
    this.name = "BudgetError";
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
}

export async function saveBudgetSettings({
  platformStore,
  businessId,
  userId,
  input,
  now = new Date(),
}) {
  const current = await budgetSettings(platformStore, businessId);
  const merged = { ...current, ...(input || {}) };
  const values = {
    enabled: input?.enabled === undefined ? Boolean(current.enabled) : Boolean(input.enabled),
    dailyTokenLimit: requiredInteger(
      merged.dailyTokenLimit,
      "Daily token limit",
      1000,
      GROQ_FREE_PLAN.tokensPerDay,
    ),
    dailyRequestLimit: requiredInteger(
      merged.dailyRequestLimit,
      "Daily request limit",
      10,
      GROQ_FREE_PLAN.requestsPerDay,
    ),
    minuteTokenLimit: requiredInteger(
      merged.minuteTokenLimit,
      "Minute token limit",
      3000,
      GROQ_FREE_PLAN.tokensPerMinute,
    ),
    minuteRequestLimit: requiredInteger(
      merged.minuteRequestLimit,
      "Minute request limit",
      5,
      GROQ_FREE_PLAN.requestsPerMinute,
    ),
    monthlyTokenLimit: requiredInteger(
      merged.monthlyTokenLimit,
      "Monthly token limit",
      10000,
      6_000_000,
    ),
    monthlyRequestLimit: requiredInteger(
      merged.monthlyRequestLimit,
      "Monthly request limit",
      100,
      30_000,
    ),
    warningPercent: requiredInteger(
      merged.warningPercent ?? DEFAULT_AI_BUDGET.warningPercent,
      "Warning percent",
      50,
      95,
    ),
    urgentReservePercent: requiredInteger(
      merged.urgentReservePercent ?? DEFAULT_AI_BUDGET.urgentReservePercent,
      "Urgent reserve percent",
      0,
      50,
    ),
  };
  if (values.dailyTokenLimit > GROQ_FREE_PLAN.tokensPerDay) {
    throw new BudgetError("INVALID_BUDGET", "The daily token limit cannot exceed the provider allowance.");
  }
  const requestedAgents = Array.isArray(input?.agents) ? input.agents : null;
  const agentInputs = requestedAgents
    ? requestedAgents.map((agent) => {
        const key = String(agent?.key || "").trim();
        if (!/^[A-Za-z0-9-]{1,64}$/.test(key)) {
          throw new BudgetError("INVALID_AGENT_BUDGET", "An agent budget has an invalid agent key.");
        }
        const fallback = agentBudgetFrom(current, key);
        return {
          key,
          dailyTokenLimit: requiredInteger(
            agent.dailyTokenLimit ?? fallback.dailyTokenLimit,
            `Token limit for ${key}`,
            100,
            GROQ_FREE_PLAN.tokensPerDay,
          ),
          dailyRequestLimit: requiredInteger(
            agent.dailyRequestLimit ?? fallback.dailyRequestLimit,
            `Request limit for ${key}`,
            1,
            GROQ_FREE_PLAN.requestsPerDay,
          ),
          priority: priorityOf(agent.priority || fallback.priority),
        };
      })
    : current.agents.map((agent) => ({
        key: agent.key,
        dailyTokenLimit: agent.dailyTokenLimit,
        dailyRequestLimit: agent.dailyRequestLimit,
        priority: agent.priority,
      }));
  const statements = [
    platformStore.db
      .prepare(
        `INSERT INTO ai_budget_settings
           (business_id, provider, enabled, daily_token_limit, daily_request_limit,
            minute_token_limit, minute_request_limit, monthly_token_limit,
            monthly_request_limit, warning_percent, urgent_reserve_percent,
            updated_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(business_id) DO UPDATE SET
           provider = excluded.provider,
           enabled = excluded.enabled,
           daily_token_limit = excluded.daily_token_limit,
           daily_request_limit = excluded.daily_request_limit,
           minute_token_limit = excluded.minute_token_limit,
           minute_request_limit = excluded.minute_request_limit,
           monthly_token_limit = excluded.monthly_token_limit,
           monthly_request_limit = excluded.monthly_request_limit,
           warning_percent = excluded.warning_percent,
           urgent_reserve_percent = excluded.urgent_reserve_percent,
           updated_by = excluded.updated_by,
           updated_at = excluded.updated_at`,
      )
      .bind(
        businessId,
        current.provider || DEFAULT_AI_BUDGET.provider,
        values.enabled ? 1 : 0,
        values.dailyTokenLimit,
        values.dailyRequestLimit,
        values.minuteTokenLimit,
        values.minuteRequestLimit,
        values.monthlyTokenLimit,
        values.monthlyRequestLimit,
        values.warningPercent,
        values.urgentReservePercent,
        userId ?? null,
        iso(now),
        iso(now),
      ),
    ...agentInputs.map((agent) =>
      platformStore.db
        .prepare(
          `INSERT INTO ai_agent_budgets
             (business_id, agent_key, daily_token_limit, daily_request_limit, priority, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(business_id, agent_key) DO UPDATE SET
             daily_token_limit = excluded.daily_token_limit,
             daily_request_limit = excluded.daily_request_limit,
             priority = excluded.priority,
             updated_at = excluded.updated_at`,
        )
        .bind(
          businessId,
          agent.key,
          agent.dailyTokenLimit,
          agent.dailyRequestLimit,
          agent.priority,
          iso(now),
        ),
    ),
  ];
  await platformStore.db.batch(statements);
  const effective = await budgetSettings(platformStore, businessId);
  const agentTokenSum = effective.agents.reduce((sum, agent) => sum + agent.dailyTokenLimit, 0);
  const agentRequestSum = effective.agents.reduce(
    (sum, agent) => sum + agent.dailyRequestLimit,
    0,
  );
  return {
    settings: effective,
    oversubscribed:
      agentTokenSum > effective.dailyTokenLimit ||
      agentRequestSum > effective.dailyRequestLimit,
    agentTokenSum,
    agentRequestSum,
  };
}

export function budgetErrorResponse(error) {
  return {
    ok: false,
    error: {
      code: error?.code || "AI_BUDGET_ERROR",
      message: String(error?.message || "The AI budget request failed."),
    },
  };
}
