-- Two-step approval for Google Sheets writes. The request stores only a hash
-- of the proposed payload; the sheet values stay in the browser until the owner
-- explicitly approves the second request.

CREATE TABLE IF NOT EXISTS sheet_write_requests (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  requested_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  payload_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'executed', 'rejected', 'expired')),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  approved_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  approved_at TEXT,
  executed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_sheet_write_requests_business
  ON sheet_write_requests(business_id, created_at DESC);

INSERT OR IGNORE INTO schema_migrations (version, applied_at)
  VALUES ('0027_sheet_write_requests', datetime('now'));
