-- Persistent multi-agent orchestration: plan, delegated steps and handoffs.
-- Every row is scoped to a server-derived business_id.

CREATE TABLE IF NOT EXISTS orchestrator_runs (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  goal TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'planning'
    CHECK (status IN ('planning', 'running', 'needs_approval', 'needs_review', 'completed', 'failed', 'cancelled')),
  plan_json TEXT NOT NULL DEFAULT '{}',
  summary TEXT,
  output_text TEXT,
  verification_json TEXT,
  error TEXT,
  started_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_orchestrator_runs_tenant
  ON orchestrator_runs(business_id, created_at DESC);

CREATE TABLE IF NOT EXISTS orchestrator_steps (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES orchestrator_runs(id) ON DELETE CASCADE,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  step_index INTEGER NOT NULL,
  agent_key TEXT NOT NULL,
  title TEXT NOT NULL,
  instruction TEXT NOT NULL,
  depends_on_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'completed', 'failed', 'needs_approval', 'skipped')),
  task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  output TEXT,
  error TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (run_id, step_index)
);

CREATE INDEX IF NOT EXISTS idx_orchestrator_steps_run
  ON orchestrator_steps(run_id, step_index);
CREATE INDEX IF NOT EXISTS idx_orchestrator_steps_task
  ON orchestrator_steps(task_id);

CREATE TABLE IF NOT EXISTS orchestrator_messages (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES orchestrator_runs(id) ON DELETE CASCADE,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  from_agent TEXT NOT NULL,
  to_agent TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('plan', 'delegation', 'result', 'handoff', 'verification')),
  content TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_orchestrator_messages_run
  ON orchestrator_messages(run_id, created_at ASC);

-- Usage rows can be attributed to the orchestration that caused them.
-- Existing direct/workflow usage rows keep a NULL run id.
ALTER TABLE ai_usage ADD COLUMN orchestrator_run_id TEXT
  REFERENCES orchestrator_runs(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_ai_usage_orchestrator_run
  ON ai_usage(business_id, orchestrator_run_id);

INSERT OR IGNORE INTO schema_migrations (version, applied_at)
VALUES ('0006_orchestrator', CURRENT_TIMESTAMP);