-- Internal per-minute protection below Groq's 8,000 tokens/minute and
-- 30 requests/minute. A restart or replay tolerates the duplicate column and
-- keeps the stored owner values.

ALTER TABLE ai_budget_settings
  ADD COLUMN minute_token_limit INTEGER NOT NULL DEFAULT 5600;

ALTER TABLE ai_budget_settings
  ADD COLUMN minute_request_limit INTEGER NOT NULL DEFAULT 21;

INSERT OR IGNORE INTO schema_migrations (version, applied_at)
  VALUES ('0022_ai_minute_budget', datetime('now'));
