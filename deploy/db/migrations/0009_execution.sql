-- Execution layer: per-step orchestration tools, job runtime state, usage
-- limits and computer-use sessions. Every statement is re-runnable.

CREATE TABLE IF NOT EXISTS orchestrator_step_tools (
  step_id TEXT PRIMARY KEY REFERENCES orchestrator_steps(id) ON DELETE CASCADE,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  run_id TEXT NOT NULL REFERENCES orchestrator_runs(id) ON DELETE CASCADE,
  tool TEXT NOT NULL,
  input_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'planned'
    CHECK (status IN ('planned', 'running', 'pending_approval', 'completed', 'failed', 'denied')),
  execution_id TEXT,
  approval_task_id TEXT,
  result TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_step_tools_run
  ON orchestrator_step_tools(business_id, run_id);
CREATE INDEX IF NOT EXISTS idx_step_tools_approval
  ON orchestrator_step_tools(business_id, approval_task_id);

CREATE TABLE IF NOT EXISTS orchestrator_cancellations (
  run_id TEXT PRIMARY KEY REFERENCES orchestrator_runs(id) ON DELETE CASCADE,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  requested_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  reason TEXT,
  created_at TEXT NOT NULL
);

-- Lease token and progress live beside the job row so a stale worker cannot
-- finalize a job that another worker has since claimed.
CREATE TABLE IF NOT EXISTS background_job_runtime (
  job_id TEXT PRIMARY KEY REFERENCES background_jobs(id) ON DELETE CASCADE,
  lease_token TEXT,
  progress_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL
);

-- Monthly limits per tenant. NULL means no limit for that dimension.
CREATE TABLE IF NOT EXISTS usage_limits (
  business_id TEXT PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE,
  monthly_token_limit INTEGER,
  monthly_cost_limit_micros INTEGER,
  monthly_execution_limit INTEGER,
  warning_percent INTEGER NOT NULL DEFAULT 80,
  updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS computer_use_sessions (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  agent_key TEXT NOT NULL,
  tool TEXT NOT NULL,
  session_ref TEXT,
  status TEXT NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested', 'running', 'completed', 'failed', 'denied', 'timed_out')),
  target TEXT,
  input_json TEXT NOT NULL DEFAULT '{}',
  result_json TEXT NOT NULL DEFAULT '{}',
  error TEXT,
  approval_task_id TEXT,
  started_at TEXT,
  finished_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_computer_sessions_tenant
  ON computer_use_sessions(business_id, created_at DESC);

INSERT OR IGNORE INTO schema_migrations (version, applied_at)
  VALUES ('0009_execution', datetime('now'));
