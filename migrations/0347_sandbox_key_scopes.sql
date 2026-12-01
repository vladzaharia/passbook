-- sandbox-key-backfill
-- Sandbox keys made before logs:read, members:read and the NFC scopes became mintable lack them, so a Workbench token
-- cannot be made from them (409 SANDBOX_KEY_MISSING; Roll copies the same scopes). Revoke those keys, one audit row each:
-- the person makes a new one (Make a key in the Workbench), which holds every current scope. Nothing is widened.
-- A key is picked only when the sandbox's person made it, it is named like the sandbox key, it lacks one of the 22
-- scopes a token needs (TRY_REQUIRED_SCOPES), and it lacks only scopes added after sandboxes shipped, so a narrow key
-- someone made on purpose is left alone. A key that holds all 22 works and stays, even without billing:read or
-- audit:read. The revocation time is fixed; the audit rows take the migration's own time, as 0189's do. The NOT IN
-- list is the drift: tools/sandbox-key-scopes.test.ts reads it.
INSERT INTO audit_log (at, org_id, actor_type, actor_id, action, target_type, target_id, detail)
SELECT CAST(strftime('%s', 'now') AS INTEGER) * 1000, org_id, 'system', NULL, 'api_key.revoke', 'api_key', id,
  json_object('migration', '0347', 'reason', 'sandbox key lacks scopes the Workbench needs')
FROM api_keys
WHERE revoked_at IS NULL AND kind = 'personal' AND mode = 'test' AND name = 'Sandbox key'
  AND restricted = 0 AND parent_key_id IS NULL
  AND org_id IN (SELECT id FROM orgs WHERE kind = 'developer')
  AND created_by IN (SELECT d.user_id FROM developer_sandboxes d WHERE d.org_id = api_keys.org_id)
  AND EXISTS (SELECT 1 FROM json_each('["passes:read","passes:write","holders:write","templates:read","templates:write","templates:review","templates:publish","messages:write","scans:read","connections:read","connections:write","webhooks:manage","brand:manage","org:read","org:write","wallet:write","scanning:write","scan-setup:read","nfc:read","nfc:write","logs:read","members:read"]') r WHERE r.value NOT IN (SELECT s.value FROM json_each(api_keys.scopes) s))
  AND NOT EXISTS (SELECT 1 FROM json_each('["passes:read","passes:write","holders:write","templates:read","templates:write","templates:review","templates:publish","messages:write","scans:read","connections:read","connections:write","webhooks:manage","brand:manage","org:read","org:write","wallet:write","scanning:write","scan-setup:read","nfc:read","nfc:write","audit:read","logs:read","members:read","billing:read"]') r
                  WHERE r.value NOT IN (SELECT s.value FROM json_each(api_keys.scopes) s)
                    AND r.value NOT IN ('logs:read','members:read','nfc:read','nfc:write','billing:read','audit:read'));

UPDATE api_keys SET revoked_at = 1796000000000
WHERE revoked_at IS NULL AND kind = 'personal' AND mode = 'test' AND name = 'Sandbox key'
  AND restricted = 0 AND parent_key_id IS NULL
  AND org_id IN (SELECT id FROM orgs WHERE kind = 'developer')
  AND created_by IN (SELECT d.user_id FROM developer_sandboxes d WHERE d.org_id = api_keys.org_id)
  AND EXISTS (SELECT 1 FROM json_each('["passes:read","passes:write","holders:write","templates:read","templates:write","templates:review","templates:publish","messages:write","scans:read","connections:read","connections:write","webhooks:manage","brand:manage","org:read","org:write","wallet:write","scanning:write","scan-setup:read","nfc:read","nfc:write","logs:read","members:read"]') r WHERE r.value NOT IN (SELECT s.value FROM json_each(api_keys.scopes) s))
  AND NOT EXISTS (SELECT 1 FROM json_each('["passes:read","passes:write","holders:write","templates:read","templates:write","templates:review","templates:publish","messages:write","scans:read","connections:read","connections:write","webhooks:manage","brand:manage","org:read","org:write","wallet:write","scanning:write","scan-setup:read","nfc:read","nfc:write","audit:read","logs:read","members:read","billing:read"]') r
                  WHERE r.value NOT IN (SELECT s.value FROM json_each(api_keys.scopes) s)
                    AND r.value NOT IN ('logs:read','members:read','nfc:read','nfc:write','billing:read','audit:read'));
