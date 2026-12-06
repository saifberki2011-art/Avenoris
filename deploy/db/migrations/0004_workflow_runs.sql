-- Durable workflow runs and their per-step execution records.
-- Steps execute the existing tenant AI engine; no simulated progress is stored.

CREATE TABLE IF NOT EXISTS workflow_runs (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'running'
    CHECK (status IN ('running', 'completed', 'failed', 'needs_approval', 'cancelled')),
  input_text TEXT NOT NULL DEFAULT '',
  output_text TEXT,
  error TEXT,
  started_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_workflow_runs_tenant
  ON workflow_runs(business_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_workflow_runs_workflow
  ON workflow_runs(business_id, workflow_id, created_at DESC);

CREATE TABLE IF NOT EXISTS workflow_run_steps (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES workflow_runs(id) ON DELETE CASCADE,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  step_index INTEGER NOT NULL,
  agent_key TEXT NOT NULL,
  title TEXT NOT NULL,
  instruction TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'completed', 'failed', 'needs_approval')),
  task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  output TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (run_id, step_index)
);

CREATE INDEX IF NOT EXISTS idx_workflow_run_steps_run
  ON workflow_run_steps(run_id, step_index);
CREATE INDEX IF NOT EXISTS idx_workflow_run_steps_task
  ON workflow_run_steps(task_id);

INSERT OR IGNORE INTO schema_migrations (version, applied_at)
VALUES ('0004_workflow_runs', CURRENT_TIMESTAMP);
