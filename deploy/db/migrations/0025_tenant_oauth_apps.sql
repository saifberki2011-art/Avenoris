-- Customer-owned OAuth application credentials, one app per tenant.
-- The client id is public; the client secret is sealed with the existing
-- INTEGRATION_ENCRYPTION_KEY and is never returned by the API.
-- Additive only. The existing integrations and oauth_states tables keep their
-- meaning, so the existing global Google OAuth flow remains compatible.

CREATE TABLE IF NOT EXISTS tenant_oauth_apps (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  app TEXT NOT NULL CHECK (app IN ('google')),
  client_id TEXT NOT NULL,
  client_secret_enc TEXT NOT NULL,
  test_status TEXT NOT NULL DEFAULT 'untested'
    CHECK (test_status IN ('untested', 'passed', 'failed')),
  test_detail TEXT NOT NULL DEFAULT '',
  tested_at TEXT,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (business_id, app)
);

CREATE INDEX IF NOT EXISTS idx_tenant_oauth_apps_business
  ON tenant_oauth_apps(business_id, app);

INSERT OR IGNORE INTO schema_migrations (version, applied_at)
  VALUES ('0025_tenant_oauth_apps', datetime('now'));
