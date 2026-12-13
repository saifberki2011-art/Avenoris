-- Keep failed remote revocations visible as their own status instead of hiding
-- them behind `error`. SQLite cannot widen a CHECK constraint in place, so the
-- integrations table is rebuilt with the same columns and data.

CREATE TABLE integrations_next (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'not_connected'
    CHECK (status IN ('not_connected', 'connected', 'error', 'revocation_pending')),
  config_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  credentials_enc TEXT,
  scopes_json TEXT NOT NULL DEFAULT '[]',
  connected_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  last_checked_at TEXT,
  health_json TEXT NOT NULL DEFAULT '{}',
  UNIQUE (business_id, provider)
);

INSERT INTO integrations_next
  (id, business_id, provider, status, config_json, created_at, updated_at,
   credentials_enc, scopes_json, connected_by, last_checked_at, health_json)
SELECT
  id, business_id, provider, status, config_json, created_at, updated_at,
  credentials_enc, scopes_json, connected_by, last_checked_at, health_json
FROM integrations;

DROP TABLE integrations;
ALTER TABLE integrations_next RENAME TO integrations;

CREATE INDEX IF NOT EXISTS idx_integrations_business ON integrations(business_id);

INSERT OR IGNORE INTO schema_migrations (version, applied_at)
  VALUES ('0028_integration_revocation_status', datetime('now'));
