-- Platform-level agent pause. Kept in its own table so this migration is
-- re-runnable, unlike ALTER TABLE ADD COLUMN, and so a platform pause is stored
-- separately from the tenant's own `agents.enabled` flag.
CREATE TABLE IF NOT EXISTS agent_platform_pauses (
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  agent_key TEXT NOT NULL,
  paused_at TEXT NOT NULL,
  PRIMARY KEY (business_id, agent_key)
);

CREATE INDEX IF NOT EXISTS idx_agent_platform_pauses_business
  ON agent_platform_pauses(business_id);

INSERT OR IGNORE INTO schema_migrations (version, applied_at)
  VALUES ('0008_agent_policy', datetime('now'));
