-- One private invitation can authorize exactly one guest ticket, even if the guest later revokes it.
CREATE TABLE admission_guest_invites (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode='test'),
  scope_id TEXT NOT NULL,
  scanner_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  pass_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  session_id_hash TEXT NOT NULL,
  relationship_id TEXT NOT NULL,
  relationship_generation INTEGER NOT NULL,
  owner_generation INTEGER NOT NULL,
  credential_generation INTEGER NOT NULL,
  lifecycle_generation INTEGER NOT NULL,
  profile_revision INTEGER NOT NULL,
  recovery_epoch INTEGER NOT NULL,
  user_access_revision INTEGER NOT NULL,
  scanner_generation INTEGER NOT NULL,
  session_generation INTEGER NOT NULL,
  event_generation INTEGER NOT NULL,
  operation_key TEXT NOT NULL,
  slot INTEGER NOT NULL DEFAULT 1 CHECK(slot IN (1,2)),
  token_hash TEXT NOT NULL UNIQUE CHECK(length(token_hash)=64),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK(expires_at>created_at AND expires_at<=created_at+120000),
  UNIQUE(org_id,mode,scope_id,scanner_id,session_id,operation_key,slot),
  FOREIGN KEY(org_id,mode,scope_id) REFERENCES admission_scopes(org_id,mode,id),
  FOREIGN KEY(org_id,mode,pass_id,relationship_id,relationship_generation)
    REFERENCES profile_relationships(org_id,mode,pass_id,id,relationship_generation) ON DELETE CASCADE
);
CREATE INDEX admission_guest_invite_expiry ON admission_guest_invites(expires_at);
CREATE TRIGGER admission_guest_invite_fixed BEFORE UPDATE ON admission_guest_invites
BEGIN SELECT RAISE(ABORT,'guest invitation is immutable'); END;
ALTER TABLE admission_preselections ADD COLUMN invite_id TEXT REFERENCES admission_guest_invites(id);
CREATE UNIQUE INDEX admission_guest_invite_use ON admission_preselections(invite_id) WHERE invite_id IS NOT NULL;
CREATE TRIGGER admission_guest_selection BEFORE INSERT ON admission_preselections
WHEN (NEW.role='member' AND NEW.invite_id IS NOT NULL)
  OR (NEW.role='guest' AND NOT EXISTS (
    SELECT 1 FROM admission_guest_invites i JOIN ticket_reservations t ON t.org_id=i.org_id AND t.mode=i.mode
      AND t.scope_id=i.scope_id AND t.pass_id=NEW.pass_id AND t.state='held' AND (t.expires_at IS NULL OR t.expires_at>NEW.created_at)
    WHERE i.id=NEW.invite_id AND i.org_id=NEW.org_id AND i.mode=NEW.mode AND i.scope_id=NEW.scope_id
      AND i.scanner_id=NEW.scanner_id AND i.session_id=NEW.session_id AND i.operation_key=NEW.operation_key
      AND i.pass_id<>NEW.pass_id AND i.user_id<>NEW.user_id AND i.expires_at>=NEW.expires_at
      AND i.scanner_generation=NEW.scanner_generation AND i.session_generation=NEW.session_generation
      AND i.event_generation=NEW.event_generation))
BEGIN SELECT RAISE(ABORT,'guest ticket not invited'); END;
CREATE TRIGGER admission_guest_selection_fixed BEFORE UPDATE OF invite_id ON admission_preselections
WHEN NEW.invite_id IS NOT OLD.invite_id
BEGIN SELECT RAISE(ABORT,'guest invitation changed'); END;
CREATE TRIGGER admission_guest_member BEFORE INSERT ON admission_preselections
WHEN NEW.role='member' AND EXISTS(
  SELECT 1 FROM json_each(NEW.guest_approvals) selected
  WHERE NOT EXISTS(
    SELECT 1 FROM admission_preselections guest JOIN admission_guest_invites i ON i.id=guest.invite_id
    WHERE guest.id=selected.value AND guest.role='guest' AND guest.org_id=NEW.org_id AND guest.mode=NEW.mode
      AND guest.scope_id=NEW.scope_id AND guest.session_id=NEW.session_id AND guest.scanner_id=NEW.scanner_id
      AND guest.operation_key=NEW.operation_key AND guest.revoked_at IS NULL AND guest.consumed_by IS NULL
      AND guest.expires_at>=NEW.expires_at AND i.pass_id=NEW.pass_id AND i.user_id=NEW.user_id
      AND i.session_id_hash=NEW.session_id_hash AND i.relationship_id=NEW.relationship_id
      AND i.relationship_generation=NEW.relationship_generation AND i.owner_generation=NEW.owner_generation
      AND i.credential_generation=NEW.credential_generation AND i.lifecycle_generation=NEW.lifecycle_generation
      AND i.profile_revision=NEW.profile_revision AND i.recovery_epoch=NEW.recovery_epoch
      AND i.user_access_revision=NEW.user_access_revision))
BEGIN SELECT RAISE(ABORT,'guest approval changed'); END;
