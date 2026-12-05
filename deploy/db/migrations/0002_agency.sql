-- Avenoris agency intake + platform bootstrap (additive).
-- These tables are new. No existing table, column or row is changed, so this
-- migration is safe to apply to a database created by 0001_multitenant.sql.

CREATE TABLE IF NOT EXISTS agency_requests (
  id TEXT PRIMARY KEY,
  company TEXT NOT NULL,
  contact_name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  industry TEXT,
  team_size TEXT,
  services TEXT,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new'
    CHECK (status IN ('new', 'contacted', 'qualified', 'won', 'lost')),
  note TEXT,
  source TEXT NOT NULL DEFAULT 'website',
  reviewed_by TEXT,
  reviewed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_agency_requests_created
  ON agency_requests(created_at DESC);

-- A bootstrap code can promote exactly one account, and only while the
-- platform has no active platform_owner. The claim is recorded for audit.
CREATE TABLE IF NOT EXISTS platform_bootstrap_claims (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  claimed_at TEXT NOT NULL
);

INSERT OR IGNORE INTO schema_migrations (version, applied_at)
VALUES ('0002_agency', CURRENT_TIMESTAMP);
