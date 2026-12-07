-- A platform invitation may grant Staff alone: scan-staff links in existing orgs with no other grant (design.md, point 4).
-- The "something to grant" CHECK refused it, and a CHECK cannot be altered, so `platform_invitations` is rebuilt as 0483
-- did (rows kept, indexes and triggers recreated), with `platform_admin`, `org_staff` and `more_orgs` (added after 0483)
-- now in the CREATE and the CHECK counting staff: the head org's `org_staff`, or a staff org in `more_orgs`.

-- rebuild:begin
PRAGMA defer_foreign_keys = ON;
CREATE TABLE _keep_platform_invitations AS SELECT * FROM platform_invitations;
DROP TABLE platform_invitations;

CREATE TABLE platform_invitations (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  groups TEXT NOT NULL CHECK (json_valid(groups) AND json_type(groups) = 'array' AND json_array_length(groups) BETWEEN 0 AND 5),
  developer INTEGER NOT NULL CHECK (developer IN (0, 1)),
  created_by_user TEXT REFERENCES users(id),
  created_by_key TEXT REFERENCES api_keys(id),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  claim_until INTEGER NOT NULL CHECK (claim_until >= expires_at),
  revoked_at INTEGER,
  accepted_at INTEGER,
  accepted_subject TEXT,
  swept_at INTEGER,
  personal INTEGER NOT NULL DEFAULT 0 CHECK (personal IN (0, 1)),
  name TEXT CHECK (name IS NULL OR (length(name) BETWEEN 1 AND 100 AND name = trim(name))),
  support INTEGER NOT NULL DEFAULT 0 CHECK (support IN (0, 1)),
  org_invitation_id TEXT UNIQUE REFERENCES org_invitations(id),
  new_org TEXT CHECK (new_org IS NULL OR (json_valid(new_org) AND json_type(new_org) = 'object'
    AND json_type(new_org, '$.name') = 'text' AND length(json_extract(new_org, '$.name')) BETWEEN 1 AND 120
    AND json_type(new_org, '$.slug') = 'text' AND length(json_extract(new_org, '$.slug')) BETWEEN 2 AND 64
    AND json_extract(new_org, '$.slug') GLOB '[a-z0-9]*' AND json_extract(new_org, '$.slug') NOT GLOB '*[^a-z0-9-]*'
    AND json_extract(new_org, '$.slug') NOT GLOB 'personal-*'
    AND json_type(new_org, '$.preset') = 'text' AND json_extract(new_org, '$.preset') != 'developer')),
  accepted_org_id TEXT REFERENCES orgs(id),
  platform_admin INTEGER NOT NULL DEFAULT 0
    CHECK (platform_admin IN (0, 1) AND (platform_admin = 0 OR (developer = 1 AND created_by_key IS NULL))),
  org_staff INTEGER NOT NULL DEFAULT 0 CHECK (org_staff IN (0, 1)),
  more_orgs TEXT CHECK (more_orgs IS NULL OR json_valid(more_orgs)),
  CHECK ((created_by_user IS NULL) <> (created_by_key IS NULL)),
  CHECK (revoked_at IS NULL OR accepted_at IS NULL),
  CHECK ((accepted_at IS NULL) = (accepted_subject IS NULL)),
  -- Organization: none (both null), existing (the paired org invitation) or new (its spec), never both.
  CHECK (org_invitation_id IS NULL OR new_org IS NULL),
  -- Something to grant: developer, support, personal, a group, an org or a staff link (the head's, or one in more_orgs).
  CHECK (developer = 1 OR support = 1 OR personal = 1 OR json_array_length(groups) > 0 OR org_invitation_id IS NOT NULL
    OR new_org IS NOT NULL OR org_staff = 1 OR instr(coalesce(more_orgs, ''), '"staff":true') > 0),
  -- Support is granted at the signed-in accept, so it needs a way to sign in: developer or an org.
  CHECK (support = 0 OR developer = 1 OR org_invitation_id IS NOT NULL OR new_org IS NOT NULL),
  -- A Platform key never sends support or an org (D11b-03); its older group invitations stay valid.
  CHECK (created_by_key IS NULL OR (support = 0 AND org_invitation_id IS NULL AND new_org IS NULL)),
  -- The org an accept joined or made: exactly when an invitation with an org is accepted.
  CHECK ((accepted_org_id IS NOT NULL) = (accepted_at IS NOT NULL AND (org_invitation_id IS NOT NULL OR new_org IS NOT NULL)))
);

INSERT INTO platform_invitations (id, email, token_hash, groups, developer, created_by_user, created_by_key,
  created_at, expires_at, claim_until, revoked_at, accepted_at, accepted_subject, swept_at, personal,
  name, support, org_invitation_id, new_org, accepted_org_id, platform_admin, org_staff, more_orgs)
SELECT id, email, token_hash, groups, developer, created_by_user, created_by_key,
  created_at, expires_at, claim_until, revoked_at, accepted_at, accepted_subject, swept_at, personal,
  name, support, org_invitation_id, new_org, accepted_org_id, platform_admin, org_staff, more_orgs
FROM _keep_platform_invitations;
DROP TABLE _keep_platform_invitations;

CREATE INDEX platform_invitations_open ON platform_invitations(claim_until)
  WHERE accepted_at IS NULL AND swept_at IS NULL;
CREATE INDEX platform_invitations_created_by_key ON platform_invitations(created_by_key);
CREATE INDEX platform_invitations_created_by_user ON platform_invitations(created_by_user);
CREATE INDEX platform_invitations_accepted_org ON platform_invitations(accepted_org_id);
-- One pending invitation per new-org slug; an ended one frees it.
CREATE UNIQUE INDEX platform_invitations_new_org_slug ON platform_invitations(json_extract(new_org, '$.slug'))
  WHERE new_org IS NOT NULL AND accepted_at IS NULL AND revoked_at IS NULL;

-- Group keys of a platform invitation: text, distinct, each a live group.
CREATE TRIGGER platform_invitations_valid BEFORE INSERT ON platform_invitations
WHEN EXISTS (SELECT 1 FROM json_each(NEW.groups) j WHERE j.type != 'text'
    OR NOT EXISTS (SELECT 1 FROM idp_groups g WHERE g.key = j.value AND g.deleted_at IS NULL))
  OR (SELECT count(*) FROM json_each(NEW.groups)) != (SELECT count(DISTINCT value) FROM json_each(NEW.groups))
BEGIN SELECT RAISE(ABORT, 'invalid platform invitation groups'); END;
-- The org: a paired org invitation that is open, to the same address, into an org that is not personal (insert it
-- first); or a new-org spec of exactly name, slug and a known preset.
CREATE TRIGGER platform_invitations_org_valid BEFORE INSERT ON platform_invitations
WHEN (NEW.org_invitation_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM org_invitations i JOIN orgs o ON o.id = i.org_id
      WHERE i.id = NEW.org_invitation_id AND i.email = NEW.email AND i.revoked_at IS NULL AND i.accepted_at IS NULL
        AND o.personal_user_id IS NULL))
  OR (NEW.new_org IS NOT NULL AND ((SELECT count(*) FROM json_each(NEW.new_org)) != 3
    OR NOT EXISTS (SELECT 1 FROM entitlement_preset_meta m WHERE m.preset = json_extract(NEW.new_org, '$.preset'))))
BEGIN SELECT RAISE(ABORT, 'invalid platform invitation org'); END;
CREATE TRIGGER platform_invitations_immutable BEFORE UPDATE ON platform_invitations
WHEN NEW.id IS NOT OLD.id OR NEW.email IS NOT OLD.email OR NEW.token_hash IS NOT OLD.token_hash
  OR NEW.groups IS NOT OLD.groups OR NEW.developer IS NOT OLD.developer OR NEW.personal IS NOT OLD.personal
  OR NEW.platform_admin IS NOT OLD.platform_admin
  OR NEW.name IS NOT OLD.name OR NEW.support IS NOT OLD.support
  OR NEW.org_invitation_id IS NOT OLD.org_invitation_id OR NEW.new_org IS NOT OLD.new_org
  OR NEW.org_staff IS NOT OLD.org_staff OR NEW.more_orgs IS NOT OLD.more_orgs
  OR NEW.created_by_user IS NOT OLD.created_by_user OR NEW.created_by_key IS NOT OLD.created_by_key
  OR NEW.created_at IS NOT OLD.created_at OR NEW.expires_at IS NOT OLD.expires_at
  OR NEW.claim_until < OLD.claim_until
  OR (OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS NOT OLD.revoked_at)
  OR (OLD.accepted_at IS NOT NULL AND NEW.accepted_at IS NOT OLD.accepted_at)
  OR (OLD.accepted_subject IS NOT NULL AND NEW.accepted_subject IS NOT OLD.accepted_subject)
  OR (OLD.accepted_at IS NOT NULL AND NEW.accepted_org_id IS NOT OLD.accepted_org_id)
  OR (OLD.swept_at IS NOT NULL AND NEW.swept_at IS NOT OLD.swept_at)
BEGIN SELECT RAISE(ABORT, 'immutable platform invitation'); END;
-- The accepted org is the paired invitation's org, or the new org this accept made (same instant, no members yet) under
-- the spec's slug or slug-N.
CREATE TRIGGER platform_invitations_accepted_org BEFORE UPDATE OF accepted_org_id ON platform_invitations
WHEN NEW.accepted_org_id IS NOT NULL AND OLD.accepted_org_id IS NULL AND NOT EXISTS (SELECT 1 FROM orgs o
    WHERE o.id = NEW.accepted_org_id AND o.personal_user_id IS NULL
      AND (o.id = (SELECT i.org_id FROM org_invitations i WHERE i.id = NEW.org_invitation_id)
        OR (NEW.new_org IS NOT NULL AND o.created_at = NEW.accepted_at
          AND NOT EXISTS (SELECT 1 FROM org_memberships m WHERE m.org_id = o.id)
          AND (o.slug = json_extract(NEW.new_org, '$.slug')
          OR (o.slug GLOB json_extract(NEW.new_org, '$.slug') || '-[1-9]*'
            AND substr(o.slug, length(json_extract(NEW.new_org, '$.slug')) + 2) NOT GLOB '*[^0-9]*')))))
BEGIN SELECT RAISE(ABORT, 'invalid platform invitation org'); END;
CREATE TRIGGER platform_invitations_no_delete BEFORE DELETE ON platform_invitations
BEGIN SELECT RAISE(ABORT, 'immutable platform invitation'); END;
CREATE TRIGGER platform_invitations_no_replace BEFORE INSERT ON platform_invitations
BEGIN
  SELECT CASE WHEN EXISTS (SELECT 1 FROM platform_invitations WHERE id = NEW.id)
    THEN RAISE(ABORT, 'UNIQUE constraint failed: platform_invitations.id') END;
  SELECT CASE WHEN EXISTS (SELECT 1 FROM platform_invitations WHERE token_hash = NEW.token_hash)
    THEN RAISE(ABORT, 'UNIQUE constraint failed: platform_invitations.token_hash') END;
  SELECT CASE WHEN EXISTS (SELECT 1 FROM platform_invitations WHERE org_invitation_id = NEW.org_invitation_id)
    THEN RAISE(ABORT, 'UNIQUE constraint failed: platform_invitations.org_invitation_id') END;
  SELECT CASE WHEN NEW.new_org IS NOT NULL AND NEW.accepted_at IS NULL AND NEW.revoked_at IS NULL
      AND EXISTS (SELECT 1 FROM platform_invitations WHERE new_org IS NOT NULL AND accepted_at IS NULL
        AND revoked_at IS NULL AND json_extract(new_org, '$.slug') = json_extract(NEW.new_org, '$.slug'))
    THEN RAISE(ABORT, 'UNIQUE constraint failed: index ''platform_invitations_new_org_slug''') END;
END;
CREATE TRIGGER idp_dirty_platform_invitation_ended AFTER UPDATE OF revoked_at, accepted_at, swept_at ON platform_invitations
WHEN NEW.revoked_at IS NOT OLD.revoked_at OR NEW.accepted_at IS NOT OLD.accepted_at OR NEW.swept_at IS NOT OLD.swept_at
BEGIN
  INSERT INTO idp_dirty (subject)
  SELECT c.subject FROM idp_invite_claims c WHERE c.platform_invitation_id = NEW.id
  UNION SELECT NEW.accepted_subject WHERE NEW.accepted_subject IS NOT NULL
  ON CONFLICT (subject) DO UPDATE SET version = version + 1, attempts = 0, next_at = 0;
END;
-- rebuild:end
