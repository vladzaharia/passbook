-- Org roles become one level (Admin, Manager, Issuer, Viewer) plus add-ons (Designer, Approver, Integrations, Billing).
-- template_publisher is gone: every stored occurrence is template_reviewer, once. A row that holds several levels keeps the
-- highest (org_admin > manager > pass_operator > read_only); a row that holds org_admin keeps only org_admin.
-- An IdP group rule is an any-of filter, not a grant: it only renames template_publisher, dedupes, and adds manager
-- beside pass_operator (Manager sits above Issuer, so a rule that matched Issuers keeps matching them). Never collapsed.
-- Every membership, invitation and key the rewrite changes gets one audit row (system actor, the roles before); rows already valid are neither audited nor touched.
-- Org roles are read live from these rows (access_revision moves with org and user status only), so no revision moves.
-- The immutability triggers are dropped around the rewrite and recreated as they were (0029, 0142, 0218, joined_at).

DROP TRIGGER org_memberships_immutable;
DROP TRIGGER org_invitations_immutable;
DROP TRIGGER idp_group_rules_immutable;
DROP TRIGGER api_keys_v2_immutable;

INSERT INTO audit_log (at, org_id, actor_type, actor_id, action, target_type, target_id, detail)
SELECT CAST(strftime('%s', 'now') AS INTEGER) * 1000, org_id, 'system', NULL, 'org_membership.roles', 'org_membership', id,
  json_object('migration', '0508', 'before', json(roles))
FROM org_memberships
WHERE roles IS NOT (CASE WHEN EXISTS (SELECT 1 FROM json_each(roles) WHERE value = 'org_admin') THEN '["org_admin"]'
    ELSE (SELECT json_group_array(v) FROM (SELECT v FROM (SELECT DISTINCT CASE value WHEN 'template_publisher' THEN 'template_reviewer' ELSE value END AS v FROM json_each(roles))
      WHERE v NOT IN ('org_admin','manager','pass_operator','read_only') OR v = (SELECT v FROM (SELECT DISTINCT CASE value WHEN 'template_publisher' THEN 'template_reviewer' ELSE value END AS v FROM json_each(roles)) WHERE v IN ('org_admin','manager','pass_operator','read_only') ORDER BY CASE v WHEN 'org_admin' THEN 1 WHEN 'manager' THEN 2 WHEN 'pass_operator' THEN 3 ELSE 4 END LIMIT 1)
      ORDER BY CASE v WHEN 'manager' THEN 1 WHEN 'pass_operator' THEN 2 WHEN 'read_only' THEN 3 WHEN 'template_author' THEN 4 WHEN 'template_reviewer' THEN 5 WHEN 'integration_admin' THEN 6 ELSE 7 END)) END);

INSERT INTO audit_log (at, org_id, actor_type, actor_id, action, target_type, target_id, detail)
SELECT CAST(strftime('%s', 'now') AS INTEGER) * 1000, org_id, 'system', NULL, 'org_invitation.roles', 'org_invitation', id,
  json_object('migration', '0508', 'before', json(roles))
FROM org_invitations
WHERE roles IS NOT (CASE WHEN EXISTS (SELECT 1 FROM json_each(roles) WHERE value = 'org_admin') THEN '["org_admin"]'
    ELSE (SELECT json_group_array(v) FROM (SELECT v FROM (SELECT DISTINCT CASE value WHEN 'template_publisher' THEN 'template_reviewer' ELSE value END AS v FROM json_each(roles))
      WHERE v NOT IN ('org_admin','manager','pass_operator','read_only') OR v = (SELECT v FROM (SELECT DISTINCT CASE value WHEN 'template_publisher' THEN 'template_reviewer' ELSE value END AS v FROM json_each(roles)) WHERE v IN ('org_admin','manager','pass_operator','read_only') ORDER BY CASE v WHEN 'org_admin' THEN 1 WHEN 'manager' THEN 2 WHEN 'pass_operator' THEN 3 ELSE 4 END LIMIT 1)
      ORDER BY CASE v WHEN 'manager' THEN 1 WHEN 'pass_operator' THEN 2 WHEN 'read_only' THEN 3 WHEN 'template_author' THEN 4 WHEN 'template_reviewer' THEN 5 WHEN 'integration_admin' THEN 6 ELSE 7 END)) END);

INSERT INTO audit_log (at, org_id, actor_type, actor_id, action, target_type, target_id, detail)
SELECT CAST(strftime('%s', 'now') AS INTEGER) * 1000, org_id, 'system', NULL, 'api_key.roles', 'api_key', id,
  json_object('migration', '0508', 'before', json(roles))
FROM api_keys
WHERE roles IS NOT (CASE WHEN EXISTS (SELECT 1 FROM json_each(roles) WHERE value = 'org_admin') THEN '["org_admin"]'
    ELSE (SELECT json_group_array(v) FROM (SELECT v FROM (SELECT DISTINCT CASE value WHEN 'template_publisher' THEN 'template_reviewer' ELSE value END AS v FROM json_each(roles))
      WHERE v NOT IN ('org_admin','manager','pass_operator','read_only') OR v = (SELECT v FROM (SELECT DISTINCT CASE value WHEN 'template_publisher' THEN 'template_reviewer' ELSE value END AS v FROM json_each(roles)) WHERE v IN ('org_admin','manager','pass_operator','read_only') ORDER BY CASE v WHEN 'org_admin' THEN 1 WHEN 'manager' THEN 2 WHEN 'pass_operator' THEN 3 ELSE 4 END LIMIT 1)
      ORDER BY CASE v WHEN 'manager' THEN 1 WHEN 'pass_operator' THEN 2 WHEN 'read_only' THEN 3 WHEN 'template_author' THEN 4 WHEN 'template_reviewer' THEN 5 WHEN 'integration_admin' THEN 6 ELSE 7 END)) END);

UPDATE org_memberships SET roles = CASE WHEN EXISTS (SELECT 1 FROM json_each(roles) WHERE value = 'org_admin') THEN '["org_admin"]'
    ELSE (SELECT json_group_array(v) FROM (SELECT v FROM (SELECT DISTINCT CASE value WHEN 'template_publisher' THEN 'template_reviewer' ELSE value END AS v FROM json_each(roles))
      WHERE v NOT IN ('org_admin','manager','pass_operator','read_only') OR v = (SELECT v FROM (SELECT DISTINCT CASE value WHEN 'template_publisher' THEN 'template_reviewer' ELSE value END AS v FROM json_each(roles)) WHERE v IN ('org_admin','manager','pass_operator','read_only') ORDER BY CASE v WHEN 'org_admin' THEN 1 WHEN 'manager' THEN 2 WHEN 'pass_operator' THEN 3 ELSE 4 END LIMIT 1)
      ORDER BY CASE v WHEN 'manager' THEN 1 WHEN 'pass_operator' THEN 2 WHEN 'read_only' THEN 3 WHEN 'template_author' THEN 4 WHEN 'template_reviewer' THEN 5 WHEN 'integration_admin' THEN 6 ELSE 7 END)) END
WHERE roles IS NOT (CASE WHEN EXISTS (SELECT 1 FROM json_each(roles) WHERE value = 'org_admin') THEN '["org_admin"]'
    ELSE (SELECT json_group_array(v) FROM (SELECT v FROM (SELECT DISTINCT CASE value WHEN 'template_publisher' THEN 'template_reviewer' ELSE value END AS v FROM json_each(roles))
      WHERE v NOT IN ('org_admin','manager','pass_operator','read_only') OR v = (SELECT v FROM (SELECT DISTINCT CASE value WHEN 'template_publisher' THEN 'template_reviewer' ELSE value END AS v FROM json_each(roles)) WHERE v IN ('org_admin','manager','pass_operator','read_only') ORDER BY CASE v WHEN 'org_admin' THEN 1 WHEN 'manager' THEN 2 WHEN 'pass_operator' THEN 3 ELSE 4 END LIMIT 1)
      ORDER BY CASE v WHEN 'manager' THEN 1 WHEN 'pass_operator' THEN 2 WHEN 'read_only' THEN 3 WHEN 'template_author' THEN 4 WHEN 'template_reviewer' THEN 5 WHEN 'integration_admin' THEN 6 ELSE 7 END)) END);

UPDATE org_invitations SET roles = CASE WHEN EXISTS (SELECT 1 FROM json_each(roles) WHERE value = 'org_admin') THEN '["org_admin"]'
    ELSE (SELECT json_group_array(v) FROM (SELECT v FROM (SELECT DISTINCT CASE value WHEN 'template_publisher' THEN 'template_reviewer' ELSE value END AS v FROM json_each(roles))
      WHERE v NOT IN ('org_admin','manager','pass_operator','read_only') OR v = (SELECT v FROM (SELECT DISTINCT CASE value WHEN 'template_publisher' THEN 'template_reviewer' ELSE value END AS v FROM json_each(roles)) WHERE v IN ('org_admin','manager','pass_operator','read_only') ORDER BY CASE v WHEN 'org_admin' THEN 1 WHEN 'manager' THEN 2 WHEN 'pass_operator' THEN 3 ELSE 4 END LIMIT 1)
      ORDER BY CASE v WHEN 'manager' THEN 1 WHEN 'pass_operator' THEN 2 WHEN 'read_only' THEN 3 WHEN 'template_author' THEN 4 WHEN 'template_reviewer' THEN 5 WHEN 'integration_admin' THEN 6 ELSE 7 END)) END
WHERE roles IS NOT (CASE WHEN EXISTS (SELECT 1 FROM json_each(roles) WHERE value = 'org_admin') THEN '["org_admin"]'
    ELSE (SELECT json_group_array(v) FROM (SELECT v FROM (SELECT DISTINCT CASE value WHEN 'template_publisher' THEN 'template_reviewer' ELSE value END AS v FROM json_each(roles))
      WHERE v NOT IN ('org_admin','manager','pass_operator','read_only') OR v = (SELECT v FROM (SELECT DISTINCT CASE value WHEN 'template_publisher' THEN 'template_reviewer' ELSE value END AS v FROM json_each(roles)) WHERE v IN ('org_admin','manager','pass_operator','read_only') ORDER BY CASE v WHEN 'org_admin' THEN 1 WHEN 'manager' THEN 2 WHEN 'pass_operator' THEN 3 ELSE 4 END LIMIT 1)
      ORDER BY CASE v WHEN 'manager' THEN 1 WHEN 'pass_operator' THEN 2 WHEN 'read_only' THEN 3 WHEN 'template_author' THEN 4 WHEN 'template_reviewer' THEN 5 WHEN 'integration_admin' THEN 6 ELSE 7 END)) END);

UPDATE idp_group_rules SET org_roles = (
  SELECT CASE WHEN EXISTS (SELECT 1 FROM json_each(a) WHERE value = 'pass_operator') AND NOT EXISTS (SELECT 1 FROM json_each(a) WHERE value = 'manager')
    THEN json_insert(a, '$[#]', 'manager') ELSE a END
  FROM (SELECT json_group_array(v) AS a FROM (
    SELECT CASE value WHEN 'template_publisher' THEN 'template_reviewer' ELSE value END AS v, min(key) AS k
    FROM json_each(org_roles) GROUP BY v ORDER BY k))
)
WHERE org_roles IS NOT NULL AND (org_roles LIKE '%template_publisher%' OR org_roles LIKE '%pass_operator%');

UPDATE api_keys SET roles = CASE WHEN EXISTS (SELECT 1 FROM json_each(roles) WHERE value = 'org_admin') THEN '["org_admin"]'
    ELSE (SELECT json_group_array(v) FROM (SELECT v FROM (SELECT DISTINCT CASE value WHEN 'template_publisher' THEN 'template_reviewer' ELSE value END AS v FROM json_each(roles))
      WHERE v NOT IN ('org_admin','manager','pass_operator','read_only') OR v = (SELECT v FROM (SELECT DISTINCT CASE value WHEN 'template_publisher' THEN 'template_reviewer' ELSE value END AS v FROM json_each(roles)) WHERE v IN ('org_admin','manager','pass_operator','read_only') ORDER BY CASE v WHEN 'org_admin' THEN 1 WHEN 'manager' THEN 2 WHEN 'pass_operator' THEN 3 ELSE 4 END LIMIT 1)
      ORDER BY CASE v WHEN 'manager' THEN 1 WHEN 'pass_operator' THEN 2 WHEN 'read_only' THEN 3 WHEN 'template_author' THEN 4 WHEN 'template_reviewer' THEN 5 WHEN 'integration_admin' THEN 6 ELSE 7 END)) END
WHERE roles IS NOT (CASE WHEN EXISTS (SELECT 1 FROM json_each(roles) WHERE value = 'org_admin') THEN '["org_admin"]'
    ELSE (SELECT json_group_array(v) FROM (SELECT v FROM (SELECT DISTINCT CASE value WHEN 'template_publisher' THEN 'template_reviewer' ELSE value END AS v FROM json_each(roles))
      WHERE v NOT IN ('org_admin','manager','pass_operator','read_only') OR v = (SELECT v FROM (SELECT DISTINCT CASE value WHEN 'template_publisher' THEN 'template_reviewer' ELSE value END AS v FROM json_each(roles)) WHERE v IN ('org_admin','manager','pass_operator','read_only') ORDER BY CASE v WHEN 'org_admin' THEN 1 WHEN 'manager' THEN 2 WHEN 'pass_operator' THEN 3 ELSE 4 END LIMIT 1)
      ORDER BY CASE v WHEN 'manager' THEN 1 WHEN 'pass_operator' THEN 2 WHEN 'read_only' THEN 3 WHEN 'template_author' THEN 4 WHEN 'template_reviewer' THEN 5 WHEN 'integration_admin' THEN 6 ELSE 7 END)) END);

CREATE TRIGGER org_memberships_immutable BEFORE UPDATE ON org_memberships
WHEN NEW.id IS NOT OLD.id OR NEW.org_id IS NOT OLD.org_id OR NEW.user_id IS NOT OLD.user_id
  OR NEW.invitation_id IS NOT OLD.invitation_id OR NEW.roles IS NOT OLD.roles OR NEW.created_at IS NOT OLD.created_at
  OR NEW.joined_at IS NOT OLD.joined_at
  OR OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NULL
BEGIN SELECT RAISE(ABORT, 'immutable membership'); END;

CREATE TRIGGER org_invitations_immutable BEFORE UPDATE ON org_invitations
WHEN NEW.id IS NOT OLD.id OR NEW.org_id IS NOT OLD.org_id OR NEW.email IS NOT OLD.email
  OR NEW.roles IS NOT OLD.roles OR NEW.token_hash IS NOT OLD.token_hash
  OR NEW.created_at IS NOT OLD.created_at OR NEW.expires_at IS NOT OLD.expires_at
  OR OLD.revoked_at IS NOT NULL OR OLD.accepted_at IS NOT NULL
  OR (NEW.revoked_at IS NULL AND NEW.accepted_at IS NULL)
BEGIN SELECT RAISE(ABORT, 'immutable invitation'); END;

CREATE TRIGGER idp_group_rules_immutable BEFORE UPDATE ON idp_group_rules
WHEN NEW.id IS NOT OLD.id OR NEW.group_key IS NOT OLD.group_key OR NEW.org_id IS NOT OLD.org_id
  OR NEW.org_roles IS NOT OLD.org_roles OR NEW.created_by IS NOT OLD.created_by OR NEW.created_at IS NOT OLD.created_at
  OR (OLD.ended_at IS NOT NULL AND (NEW.ended_at IS NOT OLD.ended_at OR NEW.ended_by IS NOT OLD.ended_by))
BEGIN SELECT RAISE(ABORT, 'immutable group rule'); END;

CREATE TRIGGER api_keys_v2_immutable BEFORE UPDATE ON api_keys
BEGIN
  SELECT CASE WHEN NEW.kind IS NOT OLD.kind
    OR NEW.roles IS NOT OLD.roles
    OR NEW.membership_id IS NOT OLD.membership_id
    OR NEW.restricted IS NOT OLD.restricted
    OR NEW.ip_allow IS NOT OLD.ip_allow
    OR NEW.secret_label IS NOT OLD.secret_label
    THEN RAISE(ABORT, 'api key identity is immutable') END;
  SELECT CASE WHEN NEW.retire_at IS NOT OLD.retire_at AND (
    OLD.retire_at IS NOT NULL OR typeof(NEW.retire_at) != 'integer'
    OR (NEW.expires_at IS NOT NULL AND NEW.retire_at > NEW.expires_at)
  ) THEN RAISE(ABORT, 'api key retirement is set once, before expiry') END;
END;

-- Role names are checked once at insert: the new set, one level at most, no add-on beside org_admin. Group rules are filters: names and duplicates only.
DROP TRIGGER IF EXISTS org_memberships_roles_valid;
CREATE TRIGGER org_memberships_roles_valid BEFORE INSERT ON org_memberships
WHEN json_type(NEW.roles) IS NOT 'array'
  OR EXISTS (SELECT 1 FROM json_each(NEW.roles) r WHERE r.type != 'text' OR r.value NOT IN ('org_admin','manager','pass_operator','read_only','integration_admin','template_author','template_reviewer','billing'))
  OR (SELECT count(*) FROM json_each(NEW.roles)) != (SELECT count(DISTINCT value) FROM json_each(NEW.roles))
  OR (SELECT count(*) FROM json_each(NEW.roles) WHERE value IN ('org_admin','manager','pass_operator','read_only')) > 1
  OR (EXISTS (SELECT 1 FROM json_each(NEW.roles) WHERE value = 'org_admin') AND json_array_length(NEW.roles) > 1)
BEGIN SELECT RAISE(ABORT, 'invalid role names'); END;

DROP TRIGGER IF EXISTS org_invitations_roles_valid;
CREATE TRIGGER org_invitations_roles_valid BEFORE INSERT ON org_invitations
WHEN json_type(NEW.roles) IS NOT 'array'
  OR EXISTS (SELECT 1 FROM json_each(NEW.roles) r WHERE r.type != 'text' OR r.value NOT IN ('org_admin','manager','pass_operator','read_only','integration_admin','template_author','template_reviewer','billing'))
  OR (SELECT count(*) FROM json_each(NEW.roles)) != (SELECT count(DISTINCT value) FROM json_each(NEW.roles))
  OR (SELECT count(*) FROM json_each(NEW.roles) WHERE value IN ('org_admin','manager','pass_operator','read_only')) > 1
  OR (EXISTS (SELECT 1 FROM json_each(NEW.roles) WHERE value = 'org_admin') AND json_array_length(NEW.roles) > 1)
BEGIN SELECT RAISE(ABORT, 'invalid role names'); END;

DROP TRIGGER IF EXISTS idp_group_rules_valid;
CREATE TRIGGER idp_group_rules_valid BEFORE INSERT ON idp_group_rules
WHEN NOT EXISTS (SELECT 1 FROM idp_groups g WHERE g.key = NEW.group_key AND g.deleted_at IS NULL)
  OR EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND (o.personal_user_id IS NOT NULL OR o.kind IS NOT 'standard'))
  OR (SELECT count(*) FROM idp_group_rules WHERE group_key = NEW.group_key AND ended_at IS NULL) >= 5
  OR (NEW.org_roles IS NOT NULL AND (
    EXISTS (SELECT 1 FROM json_each(NEW.org_roles) r WHERE r.type != 'text' OR r.value NOT IN ('org_admin','manager','pass_operator','read_only','integration_admin','template_author','template_reviewer','billing'))
    OR (SELECT count(*) FROM json_each(NEW.org_roles)) != (SELECT count(DISTINCT value) FROM json_each(NEW.org_roles))))
BEGIN SELECT RAISE(ABORT, 'invalid group rule'); END;
