-- A personal org holds the personal preset as it is: no per-org entitlement override is stored for it.
DELETE FROM org_entitlement_overrides WHERE org_id IN (SELECT id FROM orgs WHERE personal_user_id IS NOT NULL);
CREATE TRIGGER org_entitlement_overrides_personal_insert BEFORE INSERT ON org_entitlement_overrides
WHEN EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.personal_user_id IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'a personal org takes no entitlement overrides'); END;
CREATE TRIGGER org_entitlement_overrides_personal_update BEFORE UPDATE ON org_entitlement_overrides
WHEN EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.personal_user_id IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'a personal org takes no entitlement overrides'); END;
