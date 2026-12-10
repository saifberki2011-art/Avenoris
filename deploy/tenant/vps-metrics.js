/* Real resource snapshots for the 4 GB Hetzner VPS.

   The Cloudflare Worker cannot read the VPS memory or disk directly, so it does
   not pretend to. A small read-only script on the VPS (deploy/vps/
   avenoris-metrics.sh) posts /proc/meminfo, /proc/loadavg, /proc/stat, df and
   the n8n unit state to this module. Only a snapshot that arrived with the
   workspace token is stored. Every number shown in the dashboard comes from
   such a snapshot, or is labelled as unavailable.

   The table keeps 288 snapshots (24 hours at five-minute intervals) and prunes
   on write, so monitoring cannot grow without bound on a small server. */

const encoder = new TextEncoder();
const MAX_SNAPSHOTS = 288;
const FRESH_MS = 3 * 60 * 1000;
const STALE_MS = 30 * 60 * 1000;
const MAX_BODY_BYTES = 16 * 1024;

export class MetricsError extends Error {
  constructor(code, message, status = 400, detail = null) {
    super(message);
    this.name = "MetricsError";
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
}

function base64url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function sha256Hex(value) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
  return [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqual(left, right) {
  const a = encoder.encode(String(left || ""));
  const b = encoder.encode(String(right || ""));
  let difference = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    difference |=
      (a[index % Math.max(a.length, 1)] ?? 0) ^ (b[index % Math.max(b.length, 1)] ?? 0);
  }
  return difference === 0;
}

function number(value, { min = 0, max = 1_000_000_000, decimals = 0 } = {}) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) return null;
  const factor = 10 ** decimals;
  return Math.round(parsed * factor) / factor;
}

function integer(value, options = {}) {
  const parsed = number(value, options);
  return parsed === null ? null : Math.round(parsed);
}

function clean(value, max) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

export function metricsState(latest, now = Date.now()) {
  if (!latest?.received_at) return "never";
  const age = now - Date.parse(latest.received_at);
  if (!Number.isFinite(age)) return "never";
  if (age <= FRESH_MS) return "live";
  if (age <= STALE_MS) return "stale";
  return "offline";
}

export function dashboardWarnings(snapshot) {
  if (!snapshot) return [];
  const warnings = [];
  const total = Number(snapshot.ram_total_mb || 0);
  const used = Number(snapshot.ram_used_mb || 0);
  const available = Number(snapshot.ram_available_mb || 0);
  const ramPercent = total > 0 ? (used / total) * 100 : null;
  if (ramPercent !== null && ramPercent >= 90) {
    warnings.push({ level: "critical", message: `RAM is ${ramPercent.toFixed(0)}% used. One more heavy workflow can push the server into swap.` });
  } else if (ramPercent !== null && ramPercent >= 80) {
    warnings.push({ level: "warning", message: `RAM is ${ramPercent.toFixed(0)}% used. Keep an eye on the next workflow you activate.` });
  }
  if (available !== null && available > 0 && available < 350) {
    warnings.push({ level: "critical", message: `Only ${available} MB RAM is available. n8n and the reverse proxy need headroom.` });
  }
  const diskTotal = Number(snapshot.disk_total_mb || 0);
  const diskUsed = Number(snapshot.disk_used_mb || 0);
  if (diskTotal > 0) {
    const percent = (diskUsed / diskTotal) * 100;
    if (percent >= 90) warnings.push({ level: "critical", message: `Disk is ${percent.toFixed(0)}% used. Prune n8n execution data.` });
    else if (percent >= 80) warnings.push({ level: "warning", message: `Disk is ${percent.toFixed(0)}% used.` });
  }
  const cores = Number(snapshot.cpu_cores || 0);
  const load = Number(snapshot.load_1 || 0);
  if (cores > 0 && load > cores) {
    warnings.push({ level: "warning", message: `Load average ${load.toFixed(2)} is above the ${cores} available CPU cores.` });
  }
  if (Number(snapshot.swap_used_mb || 0) > 512) {
    warnings.push({ level: "warning", message: `Swap use is ${snapshot.swap_used_mb} MB. The server is under memory pressure.` });
  }
  if (snapshot.n8n_service && snapshot.n8n_service !== "active" && snapshot.n8n_service !== "unknown") {
    warnings.push({ level: "critical", message: `The n8n service reports "${snapshot.n8n_service}". Workflows cannot run until it is active.` });
  }
  return warnings;
}

function snapshotView(row) {
  if (!row) return null;
  const total = row.ram_total_mb === null ? null : Number(row.ram_total_mb);
  const used = row.ram_used_mb === null ? null : Number(row.ram_used_mb);
  const diskTotal = row.disk_total_mb === null ? null : Number(row.disk_total_mb);
  const diskUsed = row.disk_used_mb === null ? null : Number(row.disk_used_mb);
  return {
    receivedAt: row.received_at,
    host: row.host,
    ram: {
      totalMb: total,
      usedMb: used,
      availableMb: row.ram_available_mb === null ? null : Number(row.ram_available_mb),
      percent: total && used !== null ? Math.round((used / total) * 1000) / 10 : null,
    },
    swap: {
      totalMb: row.swap_total_mb === null ? null : Number(row.swap_total_mb),
      usedMb: row.swap_used_mb === null ? null : Number(row.swap_used_mb),
    },
    cpu: {
      percent: row.cpu_percent === null ? null : Number(row.cpu_percent),
      cores: row.cpu_cores === null ? null : Number(row.cpu_cores),
      load1: row.load_1 === null ? null : Number(row.load_1),
      load5: row.load_5 === null ? null : Number(row.load_5),
      load15: row.load_15 === null ? null : Number(row.load_15),
    },
    disk: {
      mount: row.disk_mount,
      totalMb: diskTotal,
      usedMb: diskUsed,
      availableMb: row.disk_available_mb === null ? null : Number(row.disk_available_mb),
      percent: diskTotal && diskUsed !== null ? Math.round((diskUsed / diskTotal) * 1000) / 10 : null,
    },
    n8n: {
      service: row.n8n_service,
      rssMb: row.n8n_rss_mb === null ? null : Number(row.n8n_rss_mb),
    },
    uptimeSeconds: row.uptime_seconds === null ? null : Number(row.uptime_seconds),
  };
}

export async function issueMetricsToken({ platformStore, businessId, now = new Date().toISOString() }) {
  const token = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const hash = await sha256Hex(token);
  await platformStore.run(
    `INSERT INTO vps_metric_tokens
       (business_id, token_hash, token_hint, issued_at, last_received_at, updated_at)
     VALUES (?, ?, ?, ?, NULL, ?)
     ON CONFLICT (business_id) DO UPDATE SET
       token_hash = excluded.token_hash,
       token_hint = excluded.token_hint,
       issued_at = excluded.issued_at,
       last_received_at = NULL,
       updated_at = excluded.updated_at`,
    businessId,
    hash,
    token.slice(-4),
    now,
    now,
  );
  return { token, hint: token.slice(-4), issuedAt: now, header: "x-avenoris-metrics-key" };
}

export async function verifyMetricsToken({ platformStore, businessId, token }) {
  if (!token) return false;
  const row = await platformStore.first(
    "SELECT token_hash FROM vps_metric_tokens WHERE business_id = ? LIMIT 1",
    businessId,
  );
  if (!row?.token_hash) return false;
  return timingSafeEqual(await sha256Hex(String(token)), row.token_hash);
}

export async function ingestVpsMetrics({
  platformStore,
  businessId,
  token,
  body,
  now = new Date().toISOString(),
}) {
  if (!(await verifyMetricsToken({ platformStore, businessId, token }))) {
    throw new MetricsError("METRICS_KEY_INVALID", "The metrics key is missing or invalid.", 401);
  }
  const text = typeof body === "string" ? body : JSON.stringify(body || {});
  if (text.length > MAX_BODY_BYTES) {
    throw new MetricsError("METRICS_PAYLOAD_TOO_LARGE", "The metrics payload is too large.", 413);
  }
  let data;
  try {
    data = typeof body === "string" ? JSON.parse(body || "{}") : body || {};
  } catch {
    throw new MetricsError("METRICS_PAYLOAD_INVALID", "The metrics payload is not valid JSON.", 400);
  }
  const ramTotal = integer(data.ramTotalMb, { max: 8_000_000 });
  const ramUsed = integer(data.ramUsedMb, { max: 8_000_000 });
  const ramAvailable = integer(data.ramAvailableMb, { max: 8_000_000 });
  if (ramTotal === null || ramTotal <= 0) {
    throw new MetricsError(
      "METRICS_RAM_REQUIRED",
      "ramTotalMb is required so the dashboard cannot show a percentage without a denominator.",
      400,
    );
  }
  if (ramUsed === null || ramUsed > ramTotal) {
    throw new MetricsError("METRICS_RAM_INVALID", "ramUsedMb must be a number between 0 and ramTotalMb.", 400);
  }
  const swapTotal = integer(data.swapTotalMb, { max: 8_000_000 });
  const swapUsed = integer(data.swapUsedMb, { max: 8_000_000 });
  if (swapTotal !== null && swapUsed !== null && swapUsed > swapTotal) {
    throw new MetricsError("METRICS_SWAP_INVALID", "swapUsedMb cannot be larger than swapTotalMb.", 400);
  }
  const diskTotal = integer(data.diskTotalMb, { max: 100_000_000 });
  const diskUsed = integer(data.diskUsedMb, { max: 100_000_000 });
  const diskAvailable = integer(data.diskAvailableMb, { max: 100_000_000 });
  if (diskTotal !== null && diskUsed !== null && diskUsed > diskTotal) {
    throw new MetricsError("METRICS_DISK_INVALID", "diskUsedMb cannot be larger than diskTotalMb.", 400);
  }
  if (diskTotal !== null && diskAvailable !== null && diskAvailable > diskTotal) {
    throw new MetricsError("METRICS_DISK_INVALID", "diskAvailableMb cannot be larger than diskTotalMb.", 400);
  }
  const id = crypto.randomUUID();
  await platformStore.run(
    `INSERT INTO vps_metric_snapshots
       (id, business_id, received_at, host, ram_total_mb, ram_used_mb, ram_available_mb,
        swap_total_mb, swap_used_mb, cpu_percent, cpu_cores, load_1, load_5, load_15,
        disk_total_mb, disk_used_mb, disk_available_mb, disk_mount, n8n_service,
        n8n_rss_mb, uptime_seconds)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    businessId,
    now,
    clean(data.host, 80) || "unknown",
    ramTotal,
    ramUsed,
    ramAvailable,
    swapTotal,
    swapUsed,
    number(data.cpuPercent, { max: 100, decimals: 1 }),
    integer(data.cpuCores, { min: 1, max: 256 }),
    number(data.load1, { max: 10_000, decimals: 2 }),
    number(data.load5, { max: 10_000, decimals: 2 }),
    number(data.load15, { max: 10_000, decimals: 2 }),
    diskTotal,
    diskUsed,
    diskAvailable,
    clean(data.diskMount, 120) || "/",
    clean(data.n8nService, 40) || "unknown",
    integer(data.n8nRssMb, { max: 8_000_000 }),
    integer(data.uptimeSeconds, { max: 100_000_000 }),
  );
  await platformStore.run(
    `DELETE FROM vps_metric_snapshots
      WHERE business_id = ? AND id NOT IN (
        SELECT id FROM vps_metric_snapshots WHERE business_id = ?
        ORDER BY received_at DESC LIMIT ?
      )`,
    businessId,
    businessId,
    MAX_SNAPSHOTS,
  );
  await platformStore.run(
    "UPDATE vps_metric_tokens SET last_received_at = ?, updated_at = ? WHERE business_id = ?",
    now,
    now,
    businessId,
  );
  return { ok: true, receivedAt: now, id };
}

export async function vpsOverview({ platformStore, businessId, nowMs = Date.now() }) {
  const [latest, token, n8nState, workflowCounts, running] = await Promise.all([
    platformStore
      .first(
        "SELECT * FROM vps_metric_snapshots WHERE business_id = ? ORDER BY received_at DESC LIMIT 1",
        businessId,
      )
      .catch(() => null),
    platformStore
      .first(
        "SELECT token_hint, issued_at, last_received_at FROM vps_metric_tokens WHERE business_id = ? LIMIT 1",
        businessId,
      )
      .catch(() => null),
    platformStore
      .first("SELECT * FROM n8n_sync_state WHERE business_id = ? LIMIT 1", businessId)
      .catch(() => null),
    platformStore
      .all(
        "SELECT active, COUNT(*) AS count FROM n8n_remote_workflows WHERE business_id = ? GROUP BY active",
        businessId,
      )
      .catch(() => []),
    platformStore
      .first(
        "SELECT COUNT(*) AS count FROM n8n_remote_executions WHERE business_id = ? AND status IN ('running','waiting')",
        businessId,
      )
      .catch(() => null),
  ]);
  const snapshot = snapshotView(latest);
  const state = metricsState(latest, nowMs);
  return {
    ok: true,
    checkedAt: new Date(nowMs).toISOString(),
    state,
    snapshot,
    warnings: dashboardWarnings(latest),

    token: token
      ? { hint: token.token_hint, issuedAt: token.issued_at, lastReceivedAt: token.last_received_at }
      : null,
    n8n: {
      lastSyncAt: n8nState?.last_sync_at || null,
      lastSyncError: n8nState?.last_error || null,
      activeWorkflows: Number(workflowCounts.find((row) => Number(row.active) === 1)?.count || 0),
      inactiveWorkflows: Number(workflowCounts.find((row) => Number(row.active) === 0)?.count || 0),
      runningExecutions: Number(running?.count || 0),
      runningNote: "From the last Avenoris sync or webhook. The n8n public API has no queue endpoint.",
      queue: "not exposed by the n8n public API",
    },
    thresholds: {
      freshSeconds: FRESH_MS / 1000,
      staleSeconds: STALE_MS / 1000,
      ramWarningPercent: 80,
      ramCriticalPercent: 90,
      diskWarningPercent: 80,
      diskCriticalPercent: 90,
    },
  };
}

