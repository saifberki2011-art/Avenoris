-- Gated customer onboarding.
-- A public workspace request is inert until a platform owner approves it.
-- Approval creates an onboarding business and a single-use invitation; the
-- customer account and membership only exist after the invitation is accepted.

CREATE TABLE IF NOT EXISTS workspace_requests (
  id TEXT PRIMARY KEY,
  business_name TEXT NOT NULL,
  contact_name TEXT NOT NULL,
  email TEXT NOT NULL COLLATE NOCASE,
  business_type TEXT NOT NULL,
  automation_goal TEXT NOT NULL,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected', 'activated')),
  business_id TEXT REFERENCES businesses(id) ON DELETE SET NULL,
  review_note TEXT,
  reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_workspace_requests_status
  ON workspace_requests(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_workspace_requests_email
  ON workspace_requests(email COLLATE NOCASE, created_at DESC);

-- One open request per email. A rejected request can be followed by a new one.
CREATE UNIQUE INDEX IF NOT EXISTS idx_workspace_requests_one_pending
  ON workspace_requests(email COLLATE NOCASE) WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS invitations (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL COLLATE NOCASE,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  request_id TEXT REFERENCES workspace_requests(id) ON DELETE SET NULL,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  accepted_at TEXT,
  accepted_user_id TEXT REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_invitations_email
  ON invitations(email COLLATE NOCASE, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_invitations_business
  ON invitations(business_id, accepted_at);

INSERT OR IGNORE INTO schema_migrations (version, applied_at)
VALUES ('0002_onboarding', CURRENT_TIMESTAMP);
