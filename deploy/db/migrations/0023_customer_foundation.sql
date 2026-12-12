-- First-five-customers foundation.
-- A customer is a real tenant row, created by the platform owner. Its connection
-- page is authenticated by a single-use link hash, never by an owner session.
-- Every child row carries business_id, so the existing tenant boundary applies.

CREATE TABLE IF NOT EXISTS customer_connections (
  business_id TEXT PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE,
  contact_name TEXT NOT NULL,
  contact_email TEXT NOT NULL COLLATE NOCASE,
  contact_phone TEXT NOT NULL DEFAULT '',
  website TEXT NOT NULL DEFAULT '',
  automation_goal TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  onboarding_status TEXT NOT NULL DEFAULT 'invited'
    CHECK (onboarding_status IN (
      'invited', 'connections', 'testing', 'ready', 'approved', 'rejected'
    )),
  link_hash TEXT UNIQUE,
  link_hint TEXT NOT NULL DEFAULT '',
  link_status TEXT NOT NULL DEFAULT 'active'
    CHECK (link_status IN ('active', 'revoked', 'expired')),
  link_created_at TEXT NOT NULL,
  link_rotated_at TEXT,
  link_revoked_at TEXT,
  link_expires_at TEXT NOT NULL,
  approved_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  approved_at TEXT,
  rejected_reason TEXT,
  execution_secret_enc TEXT,
  execution_hint TEXT NOT NULL DEFAULT '',
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_customer_connections_status
  ON customer_connections(onboarding_status, created_at DESC);

-- Only the non-secret shape is returned. Credentials are sealed with the
-- existing INTEGRATION_ENCRYPTION_KEY and never leave the Worker.
CREATE TABLE IF NOT EXISTS customer_integrations (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN (
    'webhook', 'custom_api', 'email_forwarding',
    'google_gmail_read', 'google_calendar_read', 'google_sheets'
  )),
  label TEXT NOT NULL,
  config_json TEXT NOT NULL DEFAULT '{}',
  credentials_enc TEXT,
  status TEXT NOT NULL DEFAULT 'configured'
    CHECK (status IN ('configured', 'verified', 'failed', 'disconnected')),
  last_test_at TEXT,
  last_test_status INTEGER,
  last_test_detail TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, provider)
);

CREATE INDEX IF NOT EXISTS idx_customer_integrations_business
  ON customer_integrations(business_id, status);

-- A mapping is created only after the shared n8n API confirms the workflow.
CREATE TABLE IF NOT EXISTS customer_workflow_maps (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  remote_id TEXT NOT NULL,
  remote_name TEXT NOT NULL,
  remote_active INTEGER NOT NULL DEFAULT 0 CHECK (remote_active IN (0, 1)),
  mapped_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  mapped_at TEXT NOT NULL,
  last_verified_at TEXT NOT NULL,
  UNIQUE (business_id, remote_id)
);

CREATE INDEX IF NOT EXISTS idx_customer_workflow_maps_business
  ON customer_workflow_maps(business_id, mapped_at DESC);

CREATE TABLE IF NOT EXISTS customer_automations (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  workflow_map_id TEXT REFERENCES customer_workflow_maps(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'ready_for_approval', 'approved', 'rejected', 'enabled')),
  test_status TEXT NOT NULL DEFAULT 'not_run'
    CHECK (test_status IN ('not_run', 'passed', 'failed')),
  test_detail TEXT NOT NULL DEFAULT '',
  tested_at TEXT,
  approved_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  approved_at TEXT,
  rejected_reason TEXT,
  enabled_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id)
);

CREATE TABLE IF NOT EXISTS customer_test_runs (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  automation_id TEXT REFERENCES customer_automations(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('passed', 'failed')),
  checks_json TEXT NOT NULL DEFAULT '[]',
  output_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_customer_test_runs_business
  ON customer_test_runs(business_id, created_at DESC);

-- A repeated delivery with the same event id opens one row. The unique index is
-- the concurrency boundary, not a read-then-write check.
CREATE TABLE IF NOT EXISTS customer_jobs (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  automation_id TEXT NOT NULL REFERENCES customer_automations(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'accepted'
    CHECK (status IN ('accepted', 'duplicate', 'blocked')),
  created_at TEXT NOT NULL,
  UNIQUE (business_id, automation_id, event_id)
);

CREATE INDEX IF NOT EXISTS idx_customer_jobs_business
  ON customer_jobs(business_id, created_at DESC);

-- n8n posts one signed final event per remote execution. The business id in
-- the path selects the tenant; the mapped workflow id and the HMAC secret are
-- checked before the row is stored. The unique key makes a re-delivery a
-- no-op, so an execution is never counted twice.
CREATE TABLE IF NOT EXISTS customer_execution_events (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  remote_execution_id TEXT NOT NULL,
  remote_workflow_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed', 'cancelled')),
  error TEXT,
  received_at TEXT NOT NULL,
  UNIQUE (business_id, remote_execution_id)
);

CREATE INDEX IF NOT EXISTS idx_customer_execution_events_business
  ON customer_execution_events(business_id, received_at DESC);

CREATE TABLE IF NOT EXISTS customer_events (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  detail TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_customer_events_business
  ON customer_events(business_id, created_at DESC);

INSERT OR IGNORE INTO schema_migrations (version, applied_at)
  VALUES ('0023_customer_foundation', datetime('now'));
