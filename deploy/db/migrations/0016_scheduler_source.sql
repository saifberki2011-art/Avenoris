-- The scheduler heartbeat must show who called the tick. A manual "Run due now"
-- is not proof that an external cron runs while the laptop is off. Only a tick
-- with source 'cron' makes a scheduled automation operational.

ALTER TABLE automation_scheduler ADD COLUMN last_tick_source TEXT;

INSERT OR IGNORE INTO schema_migrations (version, applied_at)
  VALUES ('0016_scheduler_source', datetime('now'));
