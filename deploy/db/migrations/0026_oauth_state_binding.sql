-- Browser-bound OAuth state and per-flow configuration.
-- Additive only: existing state rows remain readable but cannot complete a
-- callback until a new flow creates a binding hash.

ALTER TABLE oauth_states ADD COLUMN binding_hash TEXT;
ALTER TABLE oauth_states ADD COLUMN config_json TEXT NOT NULL DEFAULT '{}';

INSERT OR IGNORE INTO schema_migrations (version, applied_at)
  VALUES ('0026_oauth_state_binding', datetime('now'));
