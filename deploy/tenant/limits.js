/* Tenant usage limits and warnings.

   Limits are optional. When a dimension is NULL the tenant is unlimited in that
   dimension. Cost is only enforced when providers have configured rates; usage
   without a price never invents one. */

export class UsageLimitError extends Error {
  constructor(code, message, status = 429, detail = null) {
    super(message);
    this.name = "UsageLimitError";
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
}

function monthStart(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
}

export async function usageLimits(platformStore, businessId) {
  return platformStore.first(
    "SELECT * FROM usage_limits WHERE business_id = ? LIMIT 1",
    businessId,
  );
}

export async function monthUsage(platformStore, businessId, now = new Date()) {
  const since = monthStart(now);
  const row = await platformStore.first(
    `SELECT COUNT(*) AS executions,
            COALESCE(SUM(total_tokens), 0) AS tokens,
            COALESCE(SUM(cost_micros), 0) AS cost_micros,
            SUM(CASE WHEN cost_micros IS NULL THEN 1 ELSE 0 END) AS unpriced
       FROM ai_usage WHERE business_id = ? AND created_at >= ?`,
    businessId,
    since,
  );
  return {
    since,
    executions: Number(row?.executions || 0),
    tokens: Number(row?.tokens || 0),
    costMicros: Number(row?.cost_micros || 0),
    unpricedRows: Number(row?.unpriced || 0),
  };
}

function percent(used, limit) {
  if (!Number.isFinite(limit) || limit <= 0) return null;
  return Math.round((used / limit) * 1000) / 10;
}

export function usageLimitView(limits, usage) {
  const warningPercent = Number(limits?.warning_percent || 80);
  const checks = [
    {
      dimension: "tokens",
      used: usage.tokens,
      limit: limits?.monthly_token_limit ?? null,
      percent: percent(usage.tokens, Number(limits?.monthly_token_limit)),
    },
    {
      dimension: "cost",
      used: usage.costMicros,
      limit: limits?.monthly_cost_limit_micros ?? null,
      percent: percent(usage.costMicros, Number(limits?.monthly_cost_limit_micros)),
    },
    {
      dimension: "executions",
      used: usage.executions,
      limit: limits?.monthly_execution_limit ?? null,
      percent: percent(usage.executions, Number(limits?.monthly_execution_limit)),
    },
  ];
  const warnings = checks
    .filter((check) => check.limit !== null && check.percent !== null)
    .filter((check) => check.percent >= warningPercent)
    .map((check) => ({
      dimension: check.dimension,
      percent: check.percent,
      limitReached: check.percent >= 100,
    }));
  return {
    since: usage.since,
    usage,
    limits: {
      monthlyTokenLimit: limits?.monthly_token_limit ?? null,
      monthlyCostLimitMicros: limits?.monthly_cost_limit_micros ?? null,
      monthlyExecutionLimit: limits?.monthly_execution_limit ?? null,
      warningPercent,
      updatedAt: limits?.updated_at || null,
    },
    checks,
    warnings,
    costEstimated: usage.unpricedRows > 0,
  };
}

/* Called before a billable AI call. Throws a 402 when a hard limit is reached.
   A run that is already in flight closes its current step honestly through the
   normal error path; the next call is refused. */
export async function assertUsageAllowed({
  platformStore,
  businessId,
  now = new Date(),
  pendingTokens = 0,
}) {
  const limits = await usageLimits(platformStore, businessId);
  if (!limits) return null;
  const usage = await monthUsage(platformStore, businessId, now);
  if (limits.monthly_token_limit !== null && limits.monthly_token_limit !== undefined) {
    if (usage.tokens + Number(pendingTokens || 0) >= Number(limits.monthly_token_limit)) {
      throw new UsageLimitError(
        "USAGE_TOKEN_LIMIT_REACHED",
        "This workspace reached its monthly token limit. Ask the platform owner to raise it.",
        402,
        { used: usage.tokens, limit: Number(limits.monthly_token_limit) },
      );
    }
  }
  if (limits.monthly_execution_limit !== null && limits.monthly_execution_limit !== undefined) {
    if (usage.executions >= Number(limits.monthly_execution_limit)) {
      throw new UsageLimitError(
        "USAGE_EXECUTION_LIMIT_REACHED",
        "This workspace reached its monthly execution limit. Ask the platform owner to raise it.",
        402,
        { used: usage.executions, limit: Number(limits.monthly_execution_limit) },
      );
    }
  }
  if (limits.monthly_cost_limit_micros !== null && limits.monthly_cost_limit_micros !== undefined) {
    if (usage.costMicros >= Number(limits.monthly_cost_limit_micros)) {
      throw new UsageLimitError(
        "USAGE_COST_LIMIT_REACHED",
        "This workspace reached its monthly spending limit. Ask the platform owner to raise it.",
        402,
        { used: usage.costMicros, limit: Number(limits.monthly_cost_limit_micros) },
      );
    }
  }
  return { usage, limits };
}

export function normalizeLimit(value, { max = null, field = "limit" } = {}) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 0 || (max !== null && number > max)) {
    throw new UsageLimitError(
      "INVALID_LIMIT",
      `${field} must be a non-negative integer${max !== null ? ` up to ${max}` : ""}.`,
      400,
    );
  }
  return number;
}
