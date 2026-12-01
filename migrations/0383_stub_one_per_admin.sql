-- One Stub org per admin (C12, AD11), held in the database so two concurrent writes cannot both pass a read-then-write
-- check: a person is an org admin of at most one live Stub ('trial') org. The service refuses first with a message;
-- these triggers abort the whole batch of any path (org create, membership grant, role replacement, invitation accept,
-- plan change) that would make a second one, and the service maps the abort to STUB_ONE_PER_ADMIN.
CREATE TRIGGER org_memberships_stub_one_per_admin BEFORE INSERT ON org_memberships
WHEN NEW.revoked_at IS NULL AND EXISTS (SELECT 1 FROM json_each(NEW.roles) j WHERE j.value = 'org_admin')
  AND COALESCE((SELECT s.plan_id FROM billing_subscriptions s WHERE s.org_id = NEW.org_id AND s.status = 'active'), (SELECT e.preset FROM org_entitlements e WHERE e.org_id = NEW.org_id)) = 'trial'
  AND EXISTS (SELECT 1 FROM org_memberships m JOIN orgs o ON o.id = m.org_id
    WHERE m.user_id = NEW.user_id AND m.org_id != NEW.org_id AND m.revoked_at IS NULL AND EXISTS (SELECT 1 FROM json_each(m.roles) j WHERE j.value = 'org_admin')
      AND o.status = 'active' AND o.personal_user_id IS NULL AND o.kind = 'standard' AND COALESCE((SELECT s.plan_id FROM billing_subscriptions s WHERE s.org_id = o.id AND s.status = 'active'), (SELECT e.preset FROM org_entitlements e WHERE e.org_id = o.id)) = 'trial')
BEGIN SELECT RAISE(ABORT, 'STUB_ONE_PER_ADMIN'); END;

CREATE TRIGGER billing_subscriptions_stub_insert BEFORE INSERT ON billing_subscriptions
WHEN NEW.status = 'active' AND NEW.plan_id = 'trial'
  AND EXISTS (SELECT 1 FROM org_memberships n WHERE n.org_id = NEW.org_id AND n.revoked_at IS NULL AND EXISTS (SELECT 1 FROM json_each(n.roles) j WHERE j.value = 'org_admin')
    AND EXISTS (SELECT 1 FROM org_memberships m JOIN orgs o ON o.id = m.org_id
    WHERE m.user_id = n.user_id AND m.org_id != NEW.org_id AND m.revoked_at IS NULL AND EXISTS (SELECT 1 FROM json_each(m.roles) j WHERE j.value = 'org_admin')
      AND o.status = 'active' AND o.personal_user_id IS NULL AND o.kind = 'standard' AND COALESCE((SELECT s.plan_id FROM billing_subscriptions s WHERE s.org_id = o.id AND s.status = 'active'), (SELECT e.preset FROM org_entitlements e WHERE e.org_id = o.id)) = 'trial'))
BEGIN SELECT RAISE(ABORT, 'STUB_ONE_PER_ADMIN'); END;

CREATE TRIGGER billing_subscriptions_stub_update BEFORE UPDATE OF status, plan_id ON billing_subscriptions
WHEN NEW.status = 'active' AND NEW.plan_id = 'trial' AND (OLD.status != 'active' OR OLD.plan_id != 'trial')
  AND EXISTS (SELECT 1 FROM org_memberships n WHERE n.org_id = NEW.org_id AND n.revoked_at IS NULL AND EXISTS (SELECT 1 FROM json_each(n.roles) j WHERE j.value = 'org_admin')
    AND EXISTS (SELECT 1 FROM org_memberships m JOIN orgs o ON o.id = m.org_id
    WHERE m.user_id = n.user_id AND m.org_id != NEW.org_id AND m.revoked_at IS NULL AND EXISTS (SELECT 1 FROM json_each(m.roles) j WHERE j.value = 'org_admin')
      AND o.status = 'active' AND o.personal_user_id IS NULL AND o.kind = 'standard' AND COALESCE((SELECT s.plan_id FROM billing_subscriptions s WHERE s.org_id = o.id AND s.status = 'active'), (SELECT e.preset FROM org_entitlements e WHERE e.org_id = o.id)) = 'trial'))
BEGIN SELECT RAISE(ABORT, 'STUB_ONE_PER_ADMIN'); END;

CREATE TRIGGER org_entitlements_stub_preset BEFORE UPDATE OF preset ON org_entitlements
WHEN NEW.preset = 'trial' AND OLD.preset != 'trial'
  AND NOT EXISTS (SELECT 1 FROM billing_subscriptions s WHERE s.org_id = NEW.org_id AND s.status = 'active')
  AND EXISTS (SELECT 1 FROM org_memberships n WHERE n.org_id = NEW.org_id AND n.revoked_at IS NULL AND EXISTS (SELECT 1 FROM json_each(n.roles) j WHERE j.value = 'org_admin')
    AND EXISTS (SELECT 1 FROM org_memberships m JOIN orgs o ON o.id = m.org_id
    WHERE m.user_id = n.user_id AND m.org_id != NEW.org_id AND m.revoked_at IS NULL AND EXISTS (SELECT 1 FROM json_each(m.roles) j WHERE j.value = 'org_admin')
      AND o.status = 'active' AND o.personal_user_id IS NULL AND o.kind = 'standard' AND COALESCE((SELECT s.plan_id FROM billing_subscriptions s WHERE s.org_id = o.id AND s.status = 'active'), (SELECT e.preset FROM org_entitlements e WHERE e.org_id = o.id)) = 'trial'))
BEGIN SELECT RAISE(ABORT, 'STUB_ONE_PER_ADMIN'); END;
