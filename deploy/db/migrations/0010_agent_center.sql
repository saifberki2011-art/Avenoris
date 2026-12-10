-- Agent Center, live execution events, cancellable/retryable tasks, audited
-- n8n API operations and the central assistant conversation.
-- Additive and re-runnable: no ALTER TABLE, only CREATE ... IF NOT EXISTS.

-- Tenant-owned agent metadata that does not belong in the frozen server
-- registry. Built-in agents get a row lazily; custom agents require one.
-- Instructions stay in agent_configs so there is exactly one instruction
-- source for every execution path. `agent_key` is server-generated and unique
-- per business; the display name still lives on `agents.name`.
CREATE TABLE IF NOT EXISTS agent_profiles (
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  agent_key TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  role_label TEXT NOT NULL DEFAULT '',
  permission_level TEXT NOT NULL DEFAULT 'read_only'
    CHECK (permission_level IN (
      'read_only', 'drafting', 'workflow_operator', 'external_actions', 'developer'
    )),
  model_provider TEXT,
  model_name TEXT,
  daily_task_limit INTEGER NOT NULL DEFAULT 0,
  is_custom INTEGER NOT NULL DEFAULT 0 CHECK (is_custom IN (0, 1)),
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, agent_key)
);

CREATE INDEX IF NOT EXISTS idx_agent_profiles_business
  ON agent_profiles(business_id, is_custom);

-- Append-only execution events. Every row is written by a real transition in
-- the executor or orchestrator: a received task, a provider attempt, an
-- approval gate, a failure, a cancellation. Nothing is generated for display.
CREATE TABLE IF NOT EXISTS agent_events (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
  agent_key TEXT NOT NULL,
  task_id TEXT,
  run_kind TEXT NOT NULL DEFAULT 'task'
    CHECK (run_kind IN ('task', 'orchestration', 'workflow', 'agent')),
  run_id TEXT,
  stage TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'info'
    CHECK (status IN ('info', 'running', 'completed', 'failed', 'waiting', 'cancelled')),
  detail TEXT NOT NULL DEFAULT '',
  payload_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_agent_events_business
  ON agent_events(business_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_events_agent
  ON agent_events(business_id, agent_key, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_events_task
  ON agent_events(business_id, task_id, created_at ASC);

-- Mutable runtime state for a task. Kept separate from `tasks` because SQLite
-- cannot add columns re-runnably and because cancellation/retry lineage is
-- runtime state, not a task status.
CREATE TABLE IF NOT EXISTS task_runtime (
  task_id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  agent_key TEXT NOT NULL,
  attempt INTEGER NOT NULL DEFAULT 1,
  retry_of TEXT,
  parent_task_id TEXT,
  started_at TEXT,
  finished_at TEXT,
  cancel_requested_at TEXT,
  cancel_requested_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  cancelled_at TEXT,
  model_provider TEXT,
  model_name TEXT,
  correlation_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_task_runtime_business
  ON task_runtime(business_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_task_runtime_retry
  ON task_runtime(business_id, retry_of);

-- Audited n8n public-API operations. Destructive or externally visible calls
-- (delete, activate, execute) create an approval task and run only once after a
-- human decision. `input_json` never contains credentials.
CREATE TABLE IF NOT EXISTS n8n_operations (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN (
    'create', 'update', 'delete', 'activate', 'deactivate', 'execute',
    'retry', 'stop'
  )),
  remote_id TEXT,
  input_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending_approval'
    CHECK (status IN ('pending_approval', 'running', 'completed', 'failed', 'denied')),
  approval_task_id TEXT,
  result_json TEXT NOT NULL DEFAULT '{}',
  error TEXT,
  idempotency_key TEXT,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  finished_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_n8n_operations_business
  ON n8n_operations(business_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_n8n_operations_idempotency
  ON n8n_operations(business_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- The central assistant conversation. Only real user messages and real
-- provider results are stored; a failure is stored as an assistant message
-- with status failed and its error, never as an invented answer.
CREATE TABLE IF NOT EXISTS assistant_messages (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL DEFAULT '',
  mode TEXT CHECK (mode IN ('answer', 'agent', 'orchestration', 'error')),
  agent_key TEXT,
  task_id TEXT,
  orchestration_id TEXT,
  status TEXT NOT NULL DEFAULT 'completed'
    CHECK (status IN ('completed', 'failed', 'needs_approval')),
  error_code TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_assistant_messages_business
  ON assistant_messages(business_id, created_at DESC);

INSERT OR IGNORE INTO schema_migrations (version, applied_at)
  VALUES ('0010_agent_center', datetime('now'));
