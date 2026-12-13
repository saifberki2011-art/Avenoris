-- Customer-ready automation delivery.
-- Proposals, workflow versions, inbound triggers and durable trigger events.
-- Additive only. Every row is tenant-scoped by business_id.

ALTER TABLE workflows ADD COLUMN description TEXT NOT NULL DEFAULT '';
ALTER TABLE workflows ADD COLUMN input_schema_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE workflows ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE workflows ADD COLUMN source_proposal_id TEXT;

ALTER TABLE workflow_runs ADD COLUMN orchestration_id TEXT;
ALTER TABLE workflow_runs ADD COLUMN workflow_version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE workflow_runs ADD COLUMN trigger_event_id TEXT;

CREATE INDEX IF NOT EXISTS idx_workflow_runs_orchestration
  ON workflow_runs(business_id, orchestration_id);

CREATE TABLE IF NOT EXISTS workflow_versions (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  config_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'tested', 'active', 'retired')),
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  activated_at TEXT,
  UNIQUE (workflow_id, version)
);

CREATE INDEX IF NOT EXISTS idx_workflow_versions_business
  ON workflow_versions(business_id, workflow_id, version DESC);

-- A trigger is inactive until an explicit activation decision is stored.
-- Only a SHA-256 hash of the one-time secret is kept. The clear secret is
-- returned once, at creation or rotation.
CREATE TABLE IF NOT EXISTS automation_triggers (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
  workflow_version INTEGER NOT NULL,
  name TEXT NOT NULL,
  secret_hash TEXT NOT NULL UNIQUE,
  secret_hint TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'paused'
    CHECK (status IN ('paused', 'active', 'disabled')),
  last_received_at TEXT,
  last_success_at TEXT,
  last_error TEXT,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  rotated_at TEXT,
  UNIQUE (business_id, workflow_id, name)
);

CREATE INDEX IF NOT EXISTS idx_automation_triggers_business
  ON automation_triggers(business_id, status);

-- Received events are durable before processing. The unique idempotency key
-- makes a repeated delivery a duplicate, not a second booking.
CREATE TABLE IF NOT EXISTS automation_trigger_events (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  trigger_id TEXT NOT NULL REFERENCES automation_triggers(id) ON DELETE CASCADE,
  workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  payload_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'received'
    CHECK (status IN (
      'received', 'needs_information', 'queued', 'running',
      'completed', 'failed', 'duplicate', 'rejected'
    )),
  workflow_run_id TEXT REFERENCES workflow_runs(id) ON DELETE SET NULL,
  error TEXT,
  created_at TEXT NOT NULL,
  processed_at TEXT,
  UNIQUE (business_id, trigger_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_trigger_events_business
  ON automation_trigger_events(business_id, created_at DESC);

-- The agency proposal is a separate decision from the workspace approval,
-- an action approval and workflow activation.
CREATE TABLE IF NOT EXISTS automation_proposals (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  workspace_request_id TEXT REFERENCES workspace_requests(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  problem TEXT NOT NULL DEFAULT '',
  solution TEXT NOT NULL DEFAULT '',
  trigger_json TEXT NOT NULL DEFAULT '{}',
  steps_json TEXT NOT NULL DEFAULT '[]',
  input_schema_json TEXT NOT NULL DEFAULT '{}',
  integrations_json TEXT NOT NULL DEFAULT '[]',
  outputs_json TEXT NOT NULL DEFAULT '[]',
  approvals_json TEXT NOT NULL DEFAULT '[]',
  limitations TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN (
      'draft', 'in_review', 'approved', 'rejected',
      'configured', 'tested', 'active', 'paused'
    )),
  version INTEGER NOT NULL DEFAULT 1,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  review_note TEXT,
  submitted_at TEXT,
  reviewed_at TEXT,
  activated_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_automation_proposals_business
  ON automation_proposals(business_id, created_at DESC);

INSERT OR IGNORE INTO schema_migrations (version, applied_at)
  VALUES ('0029_automation_delivery', datetime('now'));
