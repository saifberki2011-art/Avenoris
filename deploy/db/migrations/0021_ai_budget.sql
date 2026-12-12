-- Free-provider AI budgets, a rolling usage ledger and bounded result reuse.
-- Additive and re-runnable: only CREATE ... IF NOT EXISTS.
--
-- The ledger is the enforcement source. A reserved row is inserted before the
-- provider call in one conditional statement, so two concurrent requests
-- cannot both pass the same remaining allowance. The actual provider-reported
-- token count is written after the call. Failed calls release their token
-- reservation but still count as one request.

CREATE TABLE IF NOT EXISTS ai_budget_settings (
  business_id TEXT PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE,
  provider TEXT NOT NULL DEFAULT 'groq',
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  daily_token_limit INTEGER NOT NULL,
  daily_request_limit INTEGER NOT NULL,
  monthly_token_limit INTEGER NOT NULL,
  monthly_request_limit INTEGER NOT NULL,
  warning_percent INTEGER NOT NULL DEFAULT 70,
  urgent_reserve_percent INTEGER NOT NULL DEFAULT 15,
  updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_agent_budgets (
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  agent_key TEXT NOT NULL,
  daily_token_limit INTEGER NOT NULL,
  daily_request_limit INTEGER NOT NULL,
  priority TEXT NOT NULL DEFAULT 'normal'
    CHECK (priority IN ('high', 'normal', 'low')),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (business_id, agent_key)
);

CREATE TABLE IF NOT EXISTS ai_budget_ledger (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  agent_key TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  estimated_tokens INTEGER NOT NULL DEFAULT 0,
  actual_tokens INTEGER,
  token_source TEXT,
  status TEXT NOT NULL DEFAULT 'reserved'
    CHECK (status IN ('reserved', 'completed', 'failed', 'released')),
  created_at TEXT NOT NULL,
  settled_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_ai_budget_ledger_window
  ON ai_budget_ledger(business_id, provider, created_at);
CREATE INDEX IF NOT EXISTS idx_ai_budget_ledger_agent
  ON ai_budget_ledger(business_id, agent_key, created_at);

CREATE TABLE IF NOT EXISTS ai_budget_events (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  agent_key TEXT,
  kind TEXT NOT NULL
    CHECK (kind IN ('blocked', 'cache_hit', 'queued', 'resumed', 'warning')),
  code TEXT,
  detail_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ai_budget_events_business
  ON ai_budget_events(business_id, created_at DESC);

CREATE TABLE IF NOT EXISTS ai_result_cache (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  agent_key TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  output TEXT NOT NULL,
  tokens_saved INTEGER NOT NULL DEFAULT 0,
  hit_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  last_hit_at TEXT,
  expires_at TEXT NOT NULL,
  UNIQUE (business_id, agent_key, fingerprint)
);

CREATE INDEX IF NOT EXISTS idx_ai_result_cache_expiry
  ON ai_result_cache(business_id, expires_at);

INSERT OR IGNORE INTO schema_migrations (version, applied_at)
  VALUES ('0021_ai_budget', datetime('now'));
