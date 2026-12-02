-- zapier:hooks makes webhook endpoints for a connection, so a developer sandbox never holds it (a credential scope: SANDBOX_KEY_SCOPES leaves it out).
-- 0416's trigger lists the scopes left out; this recreates it with the full list. tools/sandbox-ceiling.test.ts
-- compares the latest list with MINTABLE_SCOPES minus SANDBOX_KEY_SCOPES.
DROP TRIGGER api_keys_developer_scope_ceiling;
CREATE TRIGGER api_keys_developer_scope_ceiling BEFORE INSERT ON api_keys
WHEN EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
 AND EXISTS (SELECT 1 FROM json_each(NEW.scopes) s
             WHERE s.value IN ('api-keys:write', 'assistant:run', 'billing:write', 'identities:write', 'members:write', 'scans:write', 'scanning:admin', 'nfc:keys', 'zapier:hooks'))
BEGIN SELECT RAISE(ABORT, 'a developer org key holds the sandbox ceiling'); END;
