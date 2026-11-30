-- Sandbox keys made before logs:read, members:read and the NFC scopes became mintable lack them, so a Workbench token
-- cannot be made from them (409 SANDBOX_KEY_MISSING; Roll copies the same scopes). Widen the stored scopes of live
-- "Sandbox key" keys of developer orgs that lack a scope the try token needs to the current KEY_SCOPES, all inside the
-- sandbox ceiling (the ceiling trigger checks inserts only). Deterministic: expiry is not read, an expired key stays
-- unusable. tools/sandbox-key-scopes.test.ts compares the list below with TRY_REQUIRED_SCOPES.
-- The identity trigger forbids a scopes change: lift it for this one statement and restore it as 0189 defined it.
DROP TRIGGER IF EXISTS api_keys_identity_immutable;

UPDATE api_keys
SET scopes = '["passes:read","passes:write","holders:write","templates:read","templates:write","templates:review","templates:publish","messages:write","scans:read","connections:read","connections:write","webhooks:manage","brand:manage","org:read","org:write","wallet:write","scanning:write","scan-setup:read","nfc:read","nfc:write","audit:read","logs:read","members:read","billing:read"]'
WHERE revoked_at IS NULL AND kind = 'personal' AND mode = 'test' AND name = 'Sandbox key'
  AND restricted = 0 AND parent_key_id IS NULL
  AND org_id IN (SELECT id FROM orgs WHERE kind = 'developer')
  AND EXISTS (SELECT 1 FROM json_each('["passes:read","passes:write","holders:write","templates:read","templates:write","templates:review","templates:publish","messages:write","scans:read","connections:read","connections:write","webhooks:manage","brand:manage","org:read","org:write","wallet:write","scanning:write","scan-setup:read","nfc:read","nfc:write","audit:read","logs:read","members:read","billing:read"]') r
              WHERE r.value NOT IN (SELECT s.value FROM json_each(api_keys.scopes) s));

CREATE TRIGGER api_keys_identity_immutable BEFORE UPDATE ON api_keys
BEGIN
  SELECT CASE WHEN NEW.id IS NOT OLD.id
    OR NEW.org_id IS NOT OLD.org_id
    OR NEW.name IS NOT OLD.name
    OR NEW.prefix IS NOT OLD.prefix
    OR NEW.key_hash IS NOT OLD.key_hash
    OR NEW.scopes IS NOT OLD.scopes
    OR NEW.mode IS NOT OLD.mode
    OR (NEW.created_by IS NOT OLD.created_by AND NOT (
      OLD.created_by IS NOT NULL AND NEW.created_by IS NULL
      AND NOT EXISTS (SELECT 1 FROM users WHERE id = OLD.created_by)
    ))
    OR NEW.created_at IS NOT OLD.created_at
    OR NEW.expires_at IS NOT OLD.expires_at
    THEN RAISE(ABORT, 'api key identity is immutable') END;
  SELECT CASE WHEN NEW.last_used_at IS NOT OLD.last_used_at AND (
    typeof(NEW.last_used_at) != 'integer'
    OR (OLD.last_used_at IS NOT NULL AND NEW.last_used_at < OLD.last_used_at)
  ) THEN RAISE(ABORT, 'api key last use must be monotonic') END;
  SELECT CASE WHEN NEW.revoked_at IS NOT OLD.revoked_at AND (
    OLD.revoked_at IS NOT NULL OR typeof(NEW.revoked_at) != 'integer'
  ) THEN RAISE(ABORT, 'api key revocation is irreversible') END;
END;

