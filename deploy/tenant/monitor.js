/* Structured logging and operational snapshots.

   Logs are single-line JSON so any log drain can index them. They never include
   prompt text, document text, tokens, cookies or request bodies. Counters come
   from stored rows, not from fabricated demo data. */

function nowIso() {
  return new Date().toISOString();
}

export function logEvent(level, event, fields = {}) {
  const safe = {
    level,
    event,
    at: nowIso(),
    ...fields,
  };
  const line = JSON.stringify(safe);
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export async function captureError({ platformStore, businessId = null, source, error, detail = {} }) {
  const code = error?.code || "UNHANDLED";
  const message = String(error?.message || "Unknown error").slice(0, 500);
  logEvent("error", "runtime.error", { source, code, businessId, message });
  if (!platformStore) return;
  await platformStore
    .recordError({ businessId, source, code, message, detail, now: nowIso() })
    .catch(() => {});
}

function countMap(rows, key = "status") {
  const map = {};
  for (const row of rows) map[row[key]] = Number(row.count || row.value || 0);
  return map;
}

export async function businessMonitoring({ platformStore, businessId }) {
  const [taskRows, jobStats, errorCount, usage, toolRows, integrations, documentStats] =
    await Promise.all([
      platformStore.all(
        "SELECT status, COUNT(*) AS count FROM tasks WHERE business_id = ? GROUP BY status",
        businessId,
      ),
      platformStore.jobStats(),
      platformStore.errorCount(businessId),
      platformStore.usageCostSummary(businessId),
      platformStore.all(
        "SELECT status, COUNT(*) AS count FROM tool_executions WHERE business_id = ? GROUP BY status",
        businessId,
      ),
      platformStore.listIntegrations(businessId),
      platformStore.documentStats(businessId),
    ]);
  const integrationHealth = integrations.map((row) => {
    let health = {};
    try {
      health = JSON.parse(row.health_json || "{}");
    } catch {
      health = {};
    }
    return {
      provider: row.provider,
      status: row.status,
      verified: Boolean(health.verified),
      checkedAt: row.last_checked_at,
      note: health.note || null,
    };
  });
  return {
    generatedAt: nowIso(),
    tasks: countMap(taskRows),
    tools: countMap(toolRows),
    jobs: jobStats,
    errors: errorCount,
    usage,
    documents: documentStats,
    integrations: integrationHealth,
    attention: {
      failedTasks: Number(countMap(taskRows).failed || 0),
      pendingTools: Number(countMap(toolRows).pending_approval || 0),
      failedJobs: Number(jobStats.failed || 0),
      errors: errorCount,
      integrationsNeedingAttention: integrationHealth.filter((row) => row.status === "error").length,
    },
  };
}

export async function ownerMonitoring({ platformStore }) {
  const [businesses, users, jobStats, errors, usage, toolRows] = await Promise.all([
    platformStore.countAll("businesses"),
    platformStore.countAll("users"),
    platformStore.jobStats(),
    platformStore.listPlatformErrors(25),
    platformStore.first(
      `SELECT COUNT(*) AS rows_count, COALESCE(SUM(cost_micros), 0) AS cost_micros,
              COALESCE(SUM(total_tokens), 0) AS tokens
         FROM ai_usage`,
    ),
    platformStore.all("SELECT status, COUNT(*) AS count FROM tool_executions GROUP BY status"),
  ]);
  return {
    generatedAt: nowIso(),
    businesses,
    users,
    jobs: jobStats,
    usage: {
      rows: Number(usage?.rows_count || 0),
      tokens: Number(usage?.tokens || 0),
      costMicros: Number(usage?.cost_micros || 0),
      costKnown: Number(usage?.cost_micros || 0) > 0,
    },
    tools: countMap(toolRows),
    recentErrors: errors,
    database: "configured",
  };
}

export function healthSnapshot({ env, providerStatus }) {
  return {
    ok: true,
    checkedAt: nowIso(),
    runtime: {
      database: env?.DB ? "configured" : "missing",
      objectStorage: env?.FILES ? "configured" : "missing",
      encryption: env?.INTEGRATION_ENCRYPTION_KEY ? "configured" : "missing",
      ai: providerStatus,
      execution: "same-origin worker",
    },
  };
}
