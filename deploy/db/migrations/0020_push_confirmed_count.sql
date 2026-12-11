ALTER TABLE notification_events ADD COLUMN confirmed_count INTEGER NOT NULL DEFAULT 0;

INSERT OR IGNORE INTO schema_migrations (version, applied_at)
  VALUES ('0020_push_confirmed_count', datetime('now'));
