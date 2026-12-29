-- A pass, its current owner and the people who benefit are independent authorities.
-- Keep the paged list index as the composite parent key for scoped pass references.
DROP INDEX passes_org_mode;
CREATE UNIQUE INDEX passes_org_mode ON passes (org_id, mode, id DESC);

CREATE TABLE test_people (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode = 'test'),
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','erased')),
  recovery_epoch INTEGER NOT NULL DEFAULT 1 CHECK (recovery_epoch > 0),
  profile_revision INTEGER NOT NULL DEFAULT 0 CHECK (profile_revision >= 0),
  opted_in_at INTEGER NOT NULL,
  UNIQUE (org_id, mode, id),
  UNIQUE (org_id, mode, user_id)
);
CREATE INDEX test_people_account ON test_people(user_id);
CREATE TRIGGER test_people_fixed BEFORE UPDATE OF id, org_id, mode, user_id, opted_in_at ON test_people
BEGIN SELECT RAISE(ABORT, 'test profile identity is immutable'); END;
CREATE TRIGGER test_people_epoch BEFORE UPDATE OF recovery_epoch, profile_revision, status ON test_people
WHEN NEW.recovery_epoch < OLD.recovery_epoch OR NEW.profile_revision < OLD.profile_revision
  OR (NEW.status IS NOT OLD.status AND (NEW.recovery_epoch <= OLD.recovery_epoch OR OLD.status = 'erased'))
BEGIN SELECT RAISE(ABORT, 'invalid test profile revision'); END;
CREATE TRIGGER test_people_recovery AFTER UPDATE OF access_revision, primary_email ON users
WHEN NEW.access_revision IS NOT OLD.access_revision OR NEW.primary_email IS NOT OLD.primary_email
BEGIN UPDATE test_people SET recovery_epoch = recovery_epoch + 1 WHERE user_id = NEW.id; END;
CREATE TRIGGER test_people_email_removed AFTER DELETE ON user_emails
BEGIN UPDATE test_people SET recovery_epoch = recovery_epoch + 1 WHERE user_id = OLD.user_id; END;
CREATE TRIGGER test_people_identity_removed AFTER DELETE ON auth_identities
BEGIN UPDATE test_people SET recovery_epoch = recovery_epoch + 1 WHERE user_id = OLD.user_id; END;

CREATE TABLE credential_subjects (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('live','test')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','ended')),
  selection_revision INTEGER NOT NULL DEFAULT 1 CHECK (selection_revision > 0),
  UNIQUE (org_id, mode, id)
);

CREATE TABLE subject_links (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  person_id TEXT REFERENCES people(id) ON DELETE CASCADE,
  test_person_id TEXT,
  started_at INTEGER NOT NULL,
  ended_at INTEGER CHECK (ended_at >= started_at),
  CHECK ((mode = 'live' AND person_id IS NOT NULL AND test_person_id IS NULL)
     OR (mode = 'test' AND test_person_id IS NOT NULL AND person_id IS NULL)),
  UNIQUE (org_id, mode, id, subject_id),
  FOREIGN KEY (org_id, mode, subject_id) REFERENCES credential_subjects(org_id, mode, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, mode, test_person_id) REFERENCES test_people(org_id, mode, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX subject_links_open ON subject_links(org_id, mode, subject_id) WHERE ended_at IS NULL;
CREATE UNIQUE INDEX subject_links_live ON subject_links(org_id, mode, person_id) WHERE ended_at IS NULL AND person_id IS NOT NULL;
CREATE UNIQUE INDEX subject_links_test ON subject_links(org_id, mode, test_person_id)
  WHERE ended_at IS NULL AND test_person_id IS NOT NULL;
CREATE TRIGGER subject_links_fixed BEFORE UPDATE ON subject_links
WHEN OLD.ended_at IS NOT NULL OR NEW.ended_at IS NULL OR NEW.id IS NOT OLD.id
  OR NEW.org_id IS NOT OLD.org_id OR NEW.mode IS NOT OLD.mode OR NEW.subject_id IS NOT OLD.subject_id
  OR NEW.person_id IS NOT OLD.person_id OR NEW.test_person_id IS NOT OLD.test_person_id OR NEW.started_at IS NOT OLD.started_at
BEGIN SELECT RAISE(ABORT, 'subject link can only end'); END;

CREATE TABLE profile_relationships (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  pass_id TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  subject_link_id TEXT NOT NULL,
  beneficiary_slot TEXT NOT NULL CHECK (length(beneficiary_slot) BETWEEN 1 AND 64),
  relationship_generation INTEGER NOT NULL CHECK (typeof(relationship_generation) = 'integer' AND relationship_generation > 0),
  owner_generation INTEGER NOT NULL CHECK (owner_generation > 0),
  started_at INTEGER NOT NULL,
  ended_at INTEGER CHECK (ended_at >= started_at),
  UNIQUE (org_id, mode, pass_id, id, relationship_generation),
  UNIQUE (org_id, mode, pass_id, beneficiary_slot, relationship_generation),
  FOREIGN KEY (org_id, mode, pass_id) REFERENCES passes(org_id, mode, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, mode, subject_link_id, subject_id)
    REFERENCES subject_links(org_id, mode, id, subject_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX profile_relationships_current ON profile_relationships(org_id, mode, pass_id, beneficiary_slot)
  WHERE ended_at IS NULL;
CREATE INDEX profile_relationships_subject ON profile_relationships(org_id, mode, subject_link_id, ended_at);

CREATE TABLE beneficiary_invites (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  pass_id TEXT NOT NULL,
  issuer_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  beneficiary_slot TEXT NOT NULL CHECK (length(beneficiary_slot) BETWEEN 1 AND 64 AND beneficiary_slot <> 'self'),
  owner_generation INTEGER NOT NULL CHECK (owner_generation > 0),
  token_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK (expires_at > created_at),
  used_at INTEGER,
  FOREIGN KEY (org_id, mode, pass_id) REFERENCES passes(org_id, mode, id) ON DELETE CASCADE
);
CREATE INDEX beneficiary_invites_pass ON beneficiary_invites(org_id, mode, pass_id, beneficiary_slot);
CREATE TRIGGER beneficiary_invites_immutable BEFORE UPDATE ON beneficiary_invites
WHEN OLD.used_at IS NOT NULL OR NEW.used_at IS NULL OR NEW.used_at < OLD.created_at OR NEW.used_at >= OLD.expires_at
  OR NEW.id IS NOT OLD.id OR NEW.org_id IS NOT OLD.org_id OR NEW.mode IS NOT OLD.mode
  OR NEW.pass_id IS NOT OLD.pass_id OR NEW.issuer_user_id IS NOT OLD.issuer_user_id
  OR NEW.owner_generation IS NOT OLD.owner_generation OR NEW.beneficiary_slot IS NOT OLD.beneficiary_slot
  OR NEW.token_hash IS NOT OLD.token_hash OR NEW.created_at IS NOT OLD.created_at OR NEW.expires_at IS NOT OLD.expires_at
BEGIN SELECT RAISE(ABORT, 'invitation may only be redeemed once'); END;

CREATE TRIGGER profile_relationships_authority BEFORE INSERT ON profile_relationships
WHEN NEW.ended_at IS NOT NULL OR NOT EXISTS (
  SELECT 1 FROM passes p JOIN subject_links l ON l.id = NEW.subject_link_id
    JOIN credential_subjects s ON s.id = l.subject_id
  WHERE p.id = NEW.pass_id AND p.org_id = NEW.org_id AND p.mode = NEW.mode
    AND p.owner_generation = NEW.owner_generation AND p.owner_user_id IS NOT NULL
    AND p.status = 'active' AND p.removed_at IS NULL AND p.deleted_at IS NULL AND p.test_data_quarantined = 0
    AND l.ended_at IS NULL AND s.status = 'active'
    AND NOT EXISTS (SELECT 1 FROM pass_credential_transfers t WHERE t.pass_id=p.id AND t.state='pending')
) OR NEW.relationship_generation IS NOT 1 + COALESCE((
  SELECT MAX(r.relationship_generation) FROM profile_relationships r
  WHERE r.org_id = NEW.org_id AND r.mode = NEW.mode AND r.pass_id = NEW.pass_id AND r.beneficiary_slot = NEW.beneficiary_slot
), 0)
BEGIN SELECT RAISE(ABORT, 'invalid beneficiary relationship'); END;

CREATE TRIGGER profile_relationships_end_only BEFORE UPDATE ON profile_relationships
WHEN NEW.ended_at IS NULL OR OLD.ended_at IS NOT NULL OR NEW.id IS NOT OLD.id
  OR NEW.org_id IS NOT OLD.org_id OR NEW.mode IS NOT OLD.mode OR NEW.pass_id IS NOT OLD.pass_id
  OR NEW.subject_id IS NOT OLD.subject_id OR NEW.subject_link_id IS NOT OLD.subject_link_id
  OR NEW.beneficiary_slot IS NOT OLD.beneficiary_slot OR NEW.owner_generation IS NOT OLD.owner_generation
  OR NEW.relationship_generation IS NOT OLD.relationship_generation OR NEW.started_at IS NOT OLD.started_at
BEGIN SELECT RAISE(ABORT, 'relationship can only end'); END;
CREATE TRIGGER profile_relationships_no_reuse BEFORE DELETE ON profile_relationships
WHEN EXISTS (SELECT 1 FROM passes WHERE id = OLD.pass_id)
BEGIN SELECT RAISE(ABORT, 'retain beneficiary generation while pass exists'); END;
CREATE TRIGGER profile_relationships_pass_end AFTER UPDATE OF owner_generation, deleted_at ON passes
WHEN NEW.owner_generation IS NOT OLD.owner_generation OR NEW.deleted_at IS NOT OLD.deleted_at
BEGIN
  UPDATE profile_relationships SET ended_at = max(started_at, COALESCE(NEW.deleted_at, NEW.modified_at))
    WHERE org_id = NEW.org_id AND mode = NEW.mode AND pass_id = NEW.id AND ended_at IS NULL;
END;
CREATE TRIGGER profile_relationships_link_end AFTER UPDATE OF ended_at ON subject_links
WHEN NEW.ended_at IS NOT NULL
BEGIN
  UPDATE profile_relationships SET ended_at = max(started_at, NEW.ended_at)
    WHERE org_id = NEW.org_id AND mode = NEW.mode AND subject_link_id = NEW.id AND ended_at IS NULL;
END;
CREATE TRIGGER profile_relationships_open_revision AFTER INSERT ON profile_relationships
BEGIN UPDATE credential_subjects SET selection_revision = selection_revision + 1 WHERE id = NEW.subject_id; END;
CREATE TRIGGER profile_relationships_end_revision AFTER UPDATE OF ended_at ON profile_relationships
BEGIN UPDATE credential_subjects SET selection_revision = selection_revision + 1 WHERE id = NEW.subject_id; END;
