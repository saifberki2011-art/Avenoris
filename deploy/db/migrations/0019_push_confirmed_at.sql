-- One column per migration row, so a failed statement never leaves a
-- half-applied version that cannot be retried.

ALTER TABLE notification_events ADD COLUMN confirmed_at TEXT;

INSERT OR IGNORE INTO schema_migrations (version, applied_at)
  VALUES ('0019_push_confirmed_at', datetime('now'));
