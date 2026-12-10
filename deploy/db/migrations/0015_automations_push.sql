-- Automation Center, server-side schedules, Web Push and one-shot paid-AI
-- approval. Additive and re-runnable: only CREATE ... IF NOT EXISTS.
--
-- An automation is a real executable definition. A run row is written before
-- any work starts and closed with the actual result or error. Health is derived
-- from those rows, never from the existence of a definition.

CREATE TABLE IF NOT EXISTS automations (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  action_kind TEXT NOT NULL CHECK (action_kind IN (
    'inbox_calendar_brief', 'gmail_digest', 'calendar_agenda', 'n8n_workflow'
  )),
  integration_label TEXT NOT NULL DEFAULT '',
  trigger_kind TEXT NOT NULL DEFAULT 'manual' CHECK (trigger_kind IN ('manual', 'schedule')),
  schedule_json TEXT NOT NULL DEFAULT '{}',
  action_json TEXT NOT NULL DEFAULT '{}',
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  max_attempts INTEGER NOT NULL DEFAULT 2,
  next_run_at TEXT,
  last_run_at TEXT,
  last_success_at TEXT,
  last_error TEXT,
  last_error_code TEXT,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_automations_business
  ON automations(business_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_automations_due
  ON automations(enabled, trigger_kind, next_run_at);

CREATE TABLE IF NOT EXISTS automation_runs (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  automation_id TEXT NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
  trigger TEXT NOT NULL DEFAULT 'manual'
    CHECK (trigger IN ('manual', 'schedule', 'retry', 'tick')),
  status TEXT NOT NULL DEFAULT 'running'
    CHECK (status IN ('running', 'completed', 'failed', 'skipped')),
  attempt INTEGER NOT NULL DEFAULT 1,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  summary TEXT NOT NULL DEFAULT '',
  result_json TEXT NOT NULL DEFAULT '{}',
  error_code TEXT,
  error_message TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_automation_runs_business
  ON automation_runs(business_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_automation_runs_automation
  ON automation_runs(business_id, automation_id, created_at DESC);

-- One scheduler key per workspace. Only a SHA-256 hash is stored. The token is
-- shown once when issued and is used by an external cron by header, never in a
-- URL, so it does not end up in access logs.
CREATE TABLE IF NOT EXISTS automation_scheduler (
  business_id TEXT PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE,
  token_hash TEXT,
  token_hint TEXT,
  token_issued_at TEXT,
  last_tick_at TEXT,
  tick_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS push_settings (
  business_id TEXT PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE,
  vapid_public TEXT NOT NULL,
  vapid_private_enc TEXT NOT NULL,
  subject TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'expired', 'disabled')),
  failure_count INTEGER NOT NULL DEFAULT 0,
  last_success_at TEXT,
  last_failure_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_business
  ON push_subscriptions(business_id, status);

CREATE TABLE IF NOT EXISTS notification_preferences (
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  categories_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, user_id)
);

-- A notification event is stored before delivery. The dedupe key prevents the
-- same unresolved condition from paging the owner again and again.
CREATE TABLE IF NOT EXISTS notification_events (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  dedupe_key TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  url TEXT NOT NULL DEFAULT '/os/#automations',
  severity TEXT NOT NULL DEFAULT 'warning'
    CHECK (severity IN ('info', 'warning', 'critical')),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sent', 'partial', 'failed', 'no_subscription', 'suppressed')),
  delivered INTEGER NOT NULL DEFAULT 0,
  attempted INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at TEXT NOT NULL,
  sent_at TEXT,
  UNIQUE (business_id, dedupe_key)
);

CREATE INDEX IF NOT EXISTS idx_notification_events_business
  ON notification_events(business_id, created_at DESC);

CREATE TABLE IF NOT EXISTS paid_ai_approvals (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  approved_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_paid_ai_approvals_business
  ON paid_ai_approvals(business_id, expires_at);

INSERT OR IGNORE INTO schema_migrations (version, applied_at)
  VALUES ('0015_automations_push', datetime('now'));
