-- Candidate customers (potential customers), their research evidence, notes,
-- draft-only outreach and per-notification read state.
--
-- This is additive and re-runnable. A lead belongs to exactly one business.
-- `dedupe_key` is either the normalized public website domain or a normalized
-- name plus location, so a repeated research run cannot create a second row.
-- Verified facts, assumptions and sources are separate columns; the model or
-- the connector may never claim a fact it did not observe.

CREATE TABLE IF NOT EXISTS leads (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  normalized_name TEXT NOT NULL,
  domain TEXT,
  website TEXT,
  industry TEXT NOT NULL,
  industry_label TEXT NOT NULL,
  location TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  contact_email TEXT,
  contact_phone TEXT,
  contact_source TEXT,
  contact_verified INTEGER NOT NULL DEFAULT 0 CHECK (contact_verified IN (0, 1)),
  source_name TEXT NOT NULL,
  source_url TEXT NOT NULL,
  source_license TEXT NOT NULL,
  sources_json TEXT NOT NULL DEFAULT '[]',
  observed_json TEXT NOT NULL DEFAULT '{}',
  possible_problem TEXT NOT NULL,
  problem_evidence TEXT NOT NULL,
  problem_is_assumption INTEGER NOT NULL DEFAULT 1 CHECK (problem_is_assumption IN (0, 1)),
  suggested_services_json TEXT NOT NULL DEFAULT '[]',
  why_selected TEXT NOT NULL,
  confidence TEXT NOT NULL DEFAULT 'low' CHECK (confidence IN ('low', 'medium', 'high')),
  confidence_basis TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'new'
    CHECK (status IN ('new', 'researching', 'qualified', 'interesting', 'rejected', 'contacted', 'converted')),
  assigned_agent_key TEXT NOT NULL DEFAULT 'research',
  notes TEXT NOT NULL DEFAULT '',
  dedupe_key TEXT NOT NULL,
  research_date TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE (business_id, dedupe_key)
);

CREATE INDEX IF NOT EXISTS idx_leads_business_status
  ON leads(business_id, status, updated_at);

CREATE INDEX IF NOT EXISTS idx_leads_business_domain
  ON leads(business_id, domain);

CREATE TABLE IF NOT EXISTS lead_events (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  lead_id TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_lead_events_lead
  ON lead_events(business_id, lead_id, created_at);

CREATE TABLE IF NOT EXISTS lead_drafts (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  lead_id TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft')),
  language TEXT NOT NULL DEFAULT 'nl',
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_lead_drafts_lead
  ON lead_drafts(business_id, lead_id, created_at);

CREATE TABLE IF NOT EXISTS lead_research_runs (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  task_id TEXT,
  agent_key TEXT NOT NULL DEFAULT 'research',
  query TEXT NOT NULL,
  industry TEXT NOT NULL,
  location TEXT NOT NULL,
  source_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'completed', 'failed')),
  requested_count INTEGER NOT NULL DEFAULT 0,
  found_count INTEGER NOT NULL DEFAULT 0,
  created_count INTEGER NOT NULL DEFAULT 0,
  duplicate_count INTEGER NOT NULL DEFAULT 0,
  skipped_count INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_lead_research_runs_business
  ON lead_research_runs(business_id, created_at);

-- Existing Web Push events gain a read marker. The column is per tenant event;
-- this private owner workspace has one operator. Delivery status is separate.
ALTER TABLE notification_events ADD COLUMN read_at TEXT;

CREATE INDEX IF NOT EXISTS idx_notification_events_unread
  ON notification_events(business_id, read_at, created_at);
