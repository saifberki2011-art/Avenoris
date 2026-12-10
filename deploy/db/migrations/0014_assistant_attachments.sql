-- Chat attachments: a photo or a document the owner adds to one message.
-- Rows are tenant- and user-scoped. Text is extracted at upload time; images
-- keep their compressed bytes so the provider can read them as an image block.
-- Attachments are working material, never agent instructions.

CREATE TABLE IF NOT EXISTS assistant_attachments (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('image', 'text', 'file')),
  bytes INTEGER NOT NULL,
  text_content TEXT NOT NULL DEFAULT '',
  image_base64 TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_assistant_attachments_scope
  ON assistant_attachments (business_id, user_id, created_at DESC);

INSERT OR IGNORE INTO schema_migrations (version, applied_at)
VALUES ('0014_assistant_attachments', CURRENT_TIMESTAMP);
