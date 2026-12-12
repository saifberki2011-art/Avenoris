-- Composio is the external application layer. It never owns tenant identity:
-- every row below carries the real business_id, and every lookup uses the
-- business id from a verified owner session, a hashed customer link or a
-- hashed per-tenant service token. Provider tokens stay inside Composio.
-- Avenoris stores no OAuth token from Composio.

CREATE TABLE IF NOT EXISTS composio_auth_configs (
  toolkit_slug TEXT PRIMARY KEY,
  auth_config_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  auth_scheme TEXT NOT NULL DEFAULT 'OAUTH2',
  managed INTEGER NOT NULL DEFAULT 1 CHECK (managed IN (0, 1)),
  scopes_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- One active account per app and tenant. Reconnect replaces the old account
-- after the old upstream account has been revoked.
CREATE TABLE IF NOT EXISTS composio_connections (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  toolkit_slug TEXT NOT NULL,
  auth_config_id TEXT NOT NULL,
  connected_account_id TEXT UNIQUE,
  account_label TEXT NOT NULL DEFAULT '',
  alias TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN (
      'pending', 'active', 'verified', 'failed', 'expired',
      'revoked', 'disconnected'
    )),
  status_reason TEXT NOT NULL DEFAULT '',
  scopes_json TEXT NOT NULL DEFAULT '[]',
  last_checked_at TEXT,
  last_verified_at TEXT,
  last_test_at TEXT,
  last_test_tool TEXT,
  last_test_detail TEXT NOT NULL DEFAULT '',
  connected_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  disconnected_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, toolkit_slug)
);

CREATE INDEX IF NOT EXISTS idx_composio_connections_business
  ON composio_connections(business_id, status);

CREATE INDEX IF NOT EXISTS idx_composio_connections_status
  ON composio_connections(status, updated_at DESC);

-- State is stored as a hash. The raw callback state travels only in the URL
-- that Composio redirects to, and the row is consumed exactly once.
CREATE TABLE IF NOT EXISTS composio_link_states (
  state_hash TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  toolkit_slug TEXT NOT NULL,
  connection_id TEXT NOT NULL REFERENCES composio_connections(id) ON DELETE CASCADE,
  connected_account_id TEXT NOT NULL,
  callback_url TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_composio_link_states_business
  ON composio_link_states(business_id, created_at DESC);

-- The owner hands this one private link to a customer. Only the SHA-256 hash
-- is stored; the raw value never reaches a database, log or page source.
CREATE TABLE IF NOT EXISTS composio_link_tokens (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  hint TEXT NOT NULL DEFAULT '',
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_composio_link_tokens_business
  ON composio_link_tokens(business_id, created_at DESC);

-- n8n has no owner session. It receives one tenant service token, stored only
-- as a hash, and can execute only the read actions enabled for that tenant.
CREATE TABLE IF NOT EXISTS composio_service_tokens (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL UNIQUE REFERENCES businesses(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  hint TEXT NOT NULL DEFAULT '',
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  rotated_at TEXT,
  revoked_at TEXT
);

CREATE TABLE IF NOT EXISTS composio_limits (
  business_id TEXT PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE,
  monthly_tool_limit INTEGER NOT NULL DEFAULT 500
    CHECK (monthly_tool_limit BETWEEN 1 AND 100000),
  monthly_failure_limit INTEGER NOT NULL DEFAULT 50
    CHECK (monthly_failure_limit BETWEEN 1 AND 10000),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL
);

-- Local counts are the enforcement source. The project usage API is a second
-- source for owner reporting, not a substitute for the monthly guard.
CREATE TABLE IF NOT EXISTS composio_usage (
  month TEXT NOT NULL,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  toolkit_slug TEXT NOT NULL,
  tool_calls INTEGER NOT NULL DEFAULT 0,
  failures INTEGER NOT NULL DEFAULT 0,
  trigger_events INTEGER NOT NULL DEFAULT 0,
  last_call_at TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (month, business_id, toolkit_slug)
);

CREATE INDEX IF NOT EXISTS idx_composio_usage_month
  ON composio_usage(month, business_id);

CREATE TABLE IF NOT EXISTS composio_executions (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  connection_id TEXT REFERENCES composio_connections(id) ON DELETE SET NULL,
  toolkit_slug TEXT NOT NULL,
  tool_slug TEXT NOT NULL,
  risk TEXT NOT NULL DEFAULT 'read' CHECK (risk IN ('read', 'write')),
  actor_type TEXT NOT NULL DEFAULT 'owner'
    CHECK (actor_type IN ('owner', 'customer', 'service', 'agent')),
  actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'running'
    CHECK (status IN ('running', 'completed', 'failed', 'denied', 'rate_limited')),
  arguments_json TEXT NOT NULL DEFAULT '{}',
  result_json TEXT NOT NULL DEFAULT '{}',
  error_code TEXT,
  error_message TEXT,
  composio_log_id TEXT,
  duration_ms INTEGER,
  created_at TEXT NOT NULL,
  completed_at TEXT,
  UNIQUE (business_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_composio_executions_business
  ON composio_executions(business_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_composio_executions_status
  ON composio_executions(status, created_at DESC);

-- A short cache of the official project usage endpoints. No credential and no
-- tenant payload is stored here.
CREATE TABLE IF NOT EXISTS composio_usage_cache (
  scope TEXT PRIMARY KEY,
  fetched_at TEXT NOT NULL,
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  error TEXT
);

CREATE TABLE IF NOT EXISTS composio_events (
  id TEXT PRIMARY KEY,
  business_id TEXT REFERENCES businesses(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_composio_events_business
  ON composio_events(business_id, created_at DESC);

INSERT OR IGNORE INTO schema_migrations (version, applied_at)
  VALUES ('0024_composio', datetime('now'));
