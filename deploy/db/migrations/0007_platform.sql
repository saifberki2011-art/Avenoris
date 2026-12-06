-- Platform completion: documents, integrations, n8n, tools, durable jobs,
-- monitoring, cost accounting and multi-provider attempts.
-- Additive only. Existing tables and rows keep their meaning.

ALTER TABLE ai_usage ADD COLUMN cost_micros INTEGER;
ALTER TABLE ai_usage ADD COLUMN cost_basis TEXT;
ALTER TABLE ai_usage ADD COLUMN provider_attempts_json TEXT NOT NULL DEFAULT '[]';

-- Per-tenant agent configuration. Platform prompts stay server-side; a tenant
-- may add bounded instructions and narrow (never widen) its tool permissions.
CREATE TABLE IF NOT EXISTS agent_configs (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  agent_key TEXT NOT NULL,
  instructions TEXT NOT NULL DEFAULT '',
  allowed_tools_json TEXT NOT NULL DEFAULT '[]',
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, agent_key)
);

-- Business knowledge documents. `storage` is 'r2' when a FILES binding stored
-- the original and 'd1' when the encoded original fits the D1 row budget.
CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  uploaded_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  storage TEXT NOT NULL DEFAULT 'd1' CHECK (storage IN ('d1', 'r2')),
  storage_key TEXT,
  content_b64 TEXT,
  status TEXT NOT NULL DEFAULT 'stored'
    CHECK (status IN ('stored', 'extracted', 'needs_ocr', 'failed')),
  text_chars INTEGER NOT NULL DEFAULT 0,
  extraction TEXT NOT NULL DEFAULT '',
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_documents_business
  ON documents(business_id, created_at DESC);

CREATE TABLE IF NOT EXISTS document_chunks (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  chunk_index INTEGER NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (document_id, chunk_index)
);

CREATE INDEX IF NOT EXISTS idx_document_chunks_business
  ON document_chunks(business_id, document_id, chunk_index);

-- Integration connections. The existing integrations table keeps its public
-- status/config; credentials live in a separate encrypted column.
ALTER TABLE integrations ADD COLUMN credentials_enc TEXT;
ALTER TABLE integrations ADD COLUMN scopes_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE integrations ADD COLUMN connected_by TEXT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE integrations ADD COLUMN last_checked_at TEXT;
ALTER TABLE integrations ADD COLUMN health_json TEXT NOT NULL DEFAULT '{}';

CREATE TABLE IF NOT EXISTS oauth_states (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  verifier_enc TEXT,
  redirect_uri TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_oauth_states_expiry ON oauth_states(expires_at);

CREATE TABLE IF NOT EXISTS integration_events (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  kind TEXT NOT NULL,
  detail TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_integration_events_business
  ON integration_events(business_id, created_at DESC);

-- n8n connection, workflow registry and execution history. Remote workflow ids
-- are data, never constants in application code.
CREATE TABLE IF NOT EXISTS n8n_connections (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL UNIQUE REFERENCES businesses(id) ON DELETE CASCADE,
  base_url TEXT NOT NULL,
  api_key_enc TEXT,
  webhook_secret_enc TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'connected', 'error', 'disabled')),
  last_checked_at TEXT,
  health_json TEXT NOT NULL DEFAULT '{}',
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS n8n_workflows (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  template_key TEXT,
  remote_id TEXT,
  webhook_path TEXT,
  mode TEXT NOT NULL DEFAULT 'webhook' CHECK (mode IN ('webhook', 'api')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  config_json TEXT NOT NULL DEFAULT '{}',
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_n8n_workflows_business
  ON n8n_workflows(business_id, created_at DESC);

CREATE TABLE IF NOT EXISTS n8n_executions (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  workflow_id TEXT REFERENCES n8n_workflows(id) ON DELETE SET NULL,
  remote_execution_id TEXT,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'completed', 'failed', 'cancelled')),
  trigger TEXT NOT NULL DEFAULT 'manual'
    CHECK (trigger IN ('manual', 'agent', 'webhook', 'schedule')),
  request_json TEXT NOT NULL DEFAULT '{}',
  result_json TEXT NOT NULL DEFAULT '{}',
  error TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  finished_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_n8n_executions_business
  ON n8n_executions(business_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_n8n_executions_remote
  ON n8n_executions(business_id, remote_execution_id);

CREATE TABLE IF NOT EXISTS webhook_events (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  event_id TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  UNIQUE (business_id, provider, event_id)
);

-- Tool execution records. A sensitive tool creates a row in
-- 'pending_approval'; approving the linked task executes it exactly once.
CREATE TABLE IF NOT EXISTS tool_executions (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  agent_key TEXT NOT NULL,
  tool TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('pending_approval', 'queued', 'running', 'completed', 'failed', 'denied')),
  input_json TEXT NOT NULL DEFAULT '{}',
  output_json TEXT NOT NULL DEFAULT '{}',
  error TEXT,
  approval_task_id TEXT,
  idempotency_key TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  finished_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_tool_executions_business
  ON tool_executions(business_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tool_executions_approval
  ON tool_executions(business_id, approval_task_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_tool_executions_idempotency
  ON tool_executions(business_id, agent_key, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- Durable background jobs. A Worker request may enqueue; the scheduled handler
-- or the request's waitUntil pump claims due rows with a lease. An expired
-- lease is recoverable, so a killed invocation cannot strand work forever.
CREATE TABLE IF NOT EXISTS background_jobs (
  id TEXT PRIMARY KEY,
  business_id TEXT REFERENCES businesses(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'completed', 'failed')),
  run_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  lease_until TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  finished_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_background_jobs_due
  ON background_jobs(status, run_at);

CREATE TABLE IF NOT EXISTS error_events (
  id TEXT PRIMARY KEY,
  business_id TEXT REFERENCES businesses(id) ON DELETE SET NULL,
  source TEXT NOT NULL,
  code TEXT NOT NULL,
  message TEXT NOT NULL,
  detail_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_error_events_created
  ON error_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_error_events_business
  ON error_events(business_id, created_at DESC);

CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (key, window_start)
);

INSERT OR IGNORE INTO schema_migrations (version, applied_at)
VALUES ('0007_platform', CURRENT_TIMESTAMP);
