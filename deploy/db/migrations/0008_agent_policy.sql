-- Platform-level agent pause. A tenant owner may enable or disable an agent,
-- but a platform disable always wins and cannot be undone from the tenant API.
ALTER TABLE agents ADD COLUMN platform_disabled INTEGER NOT NULL DEFAULT 0;
