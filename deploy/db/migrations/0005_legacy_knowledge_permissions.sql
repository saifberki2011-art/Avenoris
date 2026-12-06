-- Existing memberships were created before business knowledge existed. Grant
-- the new permissions without widening any other capability or role.
UPDATE business_memberships
SET permissions_json = json_insert(permissions_json, '$[#]', 'memory.write')
WHERE role = 'owner'
  AND status = 'active'
  AND permissions_json NOT LIKE '%"memory.write"%';

UPDATE business_memberships
SET permissions_json = json_insert(permissions_json, '$[#]', 'memory.read')
WHERE status = 'active'
  AND permissions_json NOT LIKE '%"memory.read"%';

INSERT OR IGNORE INTO schema_migrations (version, applied_at)
VALUES ('0005_legacy_knowledge_permissions', CURRENT_TIMESTAMP);