-- A developer org's key holds only the scopes of SANDBOX_KEY_SCOPES (src/shared/contracts/developer-home.ts), on insert
-- and on a change of its scopes or org. The list is the allowlist itself, so a new scope is refused there until it is
-- added; tools/sandbox-ceiling.test.ts compares it with SANDBOX_KEY_SCOPES.
DROP TRIGGER api_keys_developer_scope_ceiling;
CREATE TRIGGER api_keys_developer_scope_ceiling BEFORE INSERT ON api_keys
WHEN EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
 AND NEW.mode IS NOT 'live'
 AND (json_type(NEW.scopes) IS NOT 'array' OR EXISTS (SELECT 1 FROM json_each(NEW.scopes) s
             WHERE s.type <> 'text' OR s.value NOT IN ('audit:read', 'billing:read', 'brand:manage', 'connections:read', 'connections:write', 'data-requests:read', 'data-requests:write', 'holders:write', 'logs:read', 'members:read', 'messages:write', 'nfc:read', 'nfc:write', 'org:read', 'org:write', 'passes:read', 'passes:write', 'scan-setup:read', 'scanning:write', 'scans:read', 'templates:publish', 'templates:read', 'templates:review', 'templates:write', 'wallet:write', 'webhooks:manage', 'webhooks:read')))
BEGIN SELECT RAISE(ABORT, 'a developer org key holds the sandbox ceiling'); END;
CREATE TRIGGER api_keys_developer_scope_ceiling_update BEFORE UPDATE OF scopes, org_id ON api_keys
WHEN EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
 AND (json_type(NEW.scopes) IS NOT 'array' OR EXISTS (SELECT 1 FROM json_each(NEW.scopes) s
             WHERE s.type <> 'text' OR s.value NOT IN ('audit:read', 'billing:read', 'brand:manage', 'connections:read', 'connections:write', 'data-requests:read', 'data-requests:write', 'holders:write', 'logs:read', 'members:read', 'messages:write', 'nfc:read', 'nfc:write', 'org:read', 'org:write', 'passes:read', 'passes:write', 'scan-setup:read', 'scanning:write', 'scans:read', 'templates:publish', 'templates:read', 'templates:review', 'templates:write', 'wallet:write', 'webhooks:manage', 'webhooks:read')))
BEGIN SELECT RAISE(ABORT, 'a developer org key holds the sandbox ceiling'); END;
