-- Atomic per-agent daily task quota.
-- Additive and re-runnable. The primary key is the admission lock: one worker
-- can increment the counter only while it is below the configured limit.

CREATE TABLE IF NOT EXISTS agent_daily_usage (
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  agent_key TEXT NOT NULL,
  day TEXT NOT NULL,
  used_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (business_id, agent_key, day)
);

CREATE INDEX IF NOT EXISTS idx_agent_daily_usage_business
  ON agent_daily_usage(business_id, day);

INSERT OR IGNORE INTO schema_migrations (version, applied_at)
  VALUES ('0011_agent_daily_usage', datetime('now'));
