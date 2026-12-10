-- Owner-only encrypted server credentials entered from the private key panel.
-- Values are sealed with INTEGRATION_ENCRYPTION_KEY before they reach this table.
CREATE TABLE IF NOT EXISTS owner_secrets (
  name TEXT PRIMARY KEY,
  secret_enc TEXT NOT NULL,
  updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_owner_secrets_updated ON owner_secrets(updated_at);
