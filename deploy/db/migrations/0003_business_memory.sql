-- Persistent business knowledge for each tenant.
-- Every row is read and written with a server-derived business_id.
-- Content is tenant-managed reference data, never agent instructions.

CREATE TABLE IF NOT EXISTS business_memory (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'fact'
    CHECK (kind IN ('fact', 'preference', 'process', 'client')),
  pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),
  source TEXT NOT NULL DEFAULT 'manual',
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_business_memory_tenant
  ON business_memory(business_id, pinned DESC, updated_at DESC);

INSERT OR IGNORE INTO schema_migrations (version, applied_at)
VALUES ('0003_business_memory', CURRENT_TIMESTAMP);
