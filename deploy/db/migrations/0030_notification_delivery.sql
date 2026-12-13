-- Notification delivery repair.
--
-- Existing events were business-wide and owner-only. A business can hold the
-- platform owner and a customer, so the audience is now explicit and read state
-- is per user instead of per tenant.
--
-- Additive and re-runnable. `platform` is the safe default for every legacy row:
-- a customer never sees an event whose audience was not decided explicitly.

ALTER TABLE notification_events ADD COLUMN audience TEXT NOT NULL DEFAULT 'platform';
ALTER TABLE notification_events ADD COLUMN user_id TEXT REFERENCES users(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_notification_events_audience
  ON notification_events(business_id, audience, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_notification_events_user
  ON notification_events(business_id, user_id, created_at DESC);

-- One read marker per person. A shared read_at would hide an owner notification
-- from the owner as soon as a customer opened it.
CREATE TABLE IF NOT EXISTS notification_reads (
  notification_id TEXT NOT NULL REFERENCES notification_events(id) ON DELETE CASCADE,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  read_at TEXT NOT NULL,
  PRIMARY KEY (notification_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_notification_reads_user
  ON notification_reads(business_id, user_id, read_at);

-- Preserve the old business-level read marker per member, once.
INSERT OR IGNORE INTO notification_reads (notification_id, business_id, user_id, read_at)
SELECT e.id, e.business_id, m.user_id, e.read_at
  FROM notification_events e
  JOIN business_memberships m
    ON m.business_id = e.business_id AND m.status = 'active'
 WHERE e.read_at IS NOT NULL;

-- Push subscriptions carry the same delivery scope through the user row.
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user
  ON push_subscriptions(business_id, user_id, status);

INSERT OR IGNORE INTO schema_migrations (version, applied_at)
  VALUES ('0030_notification_delivery', datetime('now'));
