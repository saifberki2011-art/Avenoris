-- The central assistant can act on one agent when the owner says so directly.
-- That action needs its own stored mode. SQLite cannot widen a CHECK in place,
-- so the conversation table is rebuilt and every existing row is copied first.
-- The rebuild is re-runnable and keeps the tenant foreign keys and index.

DROP TABLE IF EXISTS assistant_messages_control;

CREATE TABLE assistant_messages_control (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL DEFAULT '',
  mode TEXT CHECK (mode IN ('answer', 'agent', 'orchestration', 'control', 'error')),
  agent_key TEXT,
  task_id TEXT,
  orchestration_id TEXT,
  status TEXT NOT NULL DEFAULT 'completed'
    CHECK (status IN ('completed', 'failed', 'needs_approval')),
  error_code TEXT,
  created_at TEXT NOT NULL
);

INSERT INTO assistant_messages_control
  (id, business_id, user_id, role, content, mode, agent_key, task_id,
   orchestration_id, status, error_code, created_at)
SELECT id, business_id, user_id, role, content, mode, agent_key, task_id,
       orchestration_id, status, error_code, created_at
FROM assistant_messages;

DROP TABLE assistant_messages;

ALTER TABLE assistant_messages_control RENAME TO assistant_messages;

CREATE INDEX IF NOT EXISTS idx_assistant_messages_business
  ON assistant_messages(business_id, created_at DESC);

INSERT OR IGNORE INTO schema_migrations (version, applied_at)
  VALUES ('0013_assistant_control_mode', datetime('now'));
