-- Real n8n workflow and execution mirror, plus VPS resource snapshots.
-- Additive and re-runnable.
--
-- A row exists only after the n8n API answered. Execution rows are unique per
-- tenant and remote id so a sync, a retry of the same webhook and a duplicate
-- delivery produce one record. The raw workflow definition is not stored: it is
-- read on demand so a large graph does not inflate D1.

CREATE TABLE IF NOT EXISTS n8n_sync_state (
  business_id TEXT PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE,
  last_attempt_at TEXT,
  last_sync_at TEXT,
  last_error TEXT,
  workflow_count INTEGER NOT NULL DEFAULT 0,
  execution_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS n8n_remote_workflows (
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  remote_id TEXT NOT NULL,
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 0 CHECK (active IN (0, 1)),
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  trigger_type TEXT NOT NULL DEFAULT 'unknown',
  trigger_label TEXT NOT NULL DEFAULT 'Unknown trigger',
  node_count INTEGER,
  tags_json TEXT NOT NULL DEFAULT '[]',
  remote_created_at TEXT,
  remote_updated_at TEXT,
  last_execution_at TEXT,
  last_execution_status TEXT,
  last_success_at TEXT,
  last_error TEXT,
  last_error_at TEXT,
  detail_synced_at TEXT,
  remote_missing INTEGER NOT NULL DEFAULT 0 CHECK (remote_missing IN (0, 1)),
  synced_at TEXT NOT NULL,
  PRIMARY KEY (business_id, remote_id)
);

CREATE INDEX IF NOT EXISTS idx_n8n_remote_workflows_active
  ON n8n_remote_workflows(business_id, active);

CREATE TABLE IF NOT EXISTS n8n_remote_executions (
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  remote_execution_id TEXT NOT NULL,
  remote_workflow_id TEXT,
  workflow_name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'unknown',
  mode TEXT NOT NULL DEFAULT '',
  started_at TEXT,
  stopped_at TEXT,
  duration_ms INTEGER,
  finished INTEGER NOT NULL DEFAULT 0 CHECK (finished IN (0, 1)),
  retry_of TEXT,
  retry_success_id TEXT,
  error_message TEXT,
  source TEXT NOT NULL DEFAULT 'sync' CHECK (source IN ('sync', 'webhook')),
  first_seen_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, remote_execution_id)
);

CREATE INDEX IF NOT EXISTS idx_n8n_remote_executions_workflow
  ON n8n_remote_executions(business_id, remote_workflow_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_n8n_remote_executions_recent
  ON n8n_remote_executions(business_id, started_at DESC);

-- A snapshot is written only by a request that carried the workspace metric
-- token. The table keeps a short history for the dashboard and is pruned on
-- write, so it cannot grow without bound on a 4 GB server.
CREATE TABLE IF NOT EXISTS vps_metric_tokens (
  business_id TEXT PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  token_hint TEXT NOT NULL DEFAULT '',
  issued_at TEXT NOT NULL,
  last_received_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS vps_metric_snapshots (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  received_at TEXT NOT NULL,
  host TEXT NOT NULL DEFAULT '',
  ram_total_mb INTEGER,
  ram_used_mb INTEGER,
  ram_available_mb INTEGER,
  swap_total_mb INTEGER,
  swap_used_mb INTEGER,
  cpu_percent REAL,
  cpu_cores INTEGER,
  load_1 REAL,
  load_5 REAL,
  load_15 REAL,
  disk_total_mb INTEGER,
  disk_used_mb INTEGER,
  disk_available_mb INTEGER,
  disk_mount TEXT NOT NULL DEFAULT '/',
  n8n_service TEXT NOT NULL DEFAULT 'unknown',
  n8n_rss_mb INTEGER,
  uptime_seconds INTEGER
);

CREATE INDEX IF NOT EXISTS idx_vps_metric_snapshots_business
  ON vps_metric_snapshots(business_id, received_at DESC);

INSERT OR IGNORE INTO schema_migrations (version, applied_at)
  VALUES ('0017_n8n_sync_metrics', datetime('now'));
