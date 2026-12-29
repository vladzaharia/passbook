-- Test issuer trust. Only public points and opaque signer references live here.
CREATE TABLE tag_record_trust (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id),
  mode TEXT NOT NULL CHECK (mode = 'test'),
  audience TEXT NOT NULL,
  profile TEXT NOT NULL CHECK (profile IN ('basic','sun')),
  epoch INTEGER NOT NULL CHECK (epoch > 0),
  digest TEXT NOT NULL CHECK (length(digest) = 64),
  proposal TEXT NOT NULL CHECK (json_valid(proposal)),
  author TEXT NOT NULL,
  author_membership TEXT NOT NULL,
  author_revision INTEGER NOT NULL,
  proposed_at INTEGER NOT NULL,
  approver TEXT,
  approved_at INTEGER,
  compromised_at INTEGER,
  CHECK ((approver IS NULL) = (approved_at IS NULL)),
  CHECK (approver IS NULL OR approver <> author),
  CHECK (compromised_at IS NULL OR approved_at IS NOT NULL),
  UNIQUE (org_id, mode, audience, profile, epoch)
);

CREATE TRIGGER tag_record_trust_insert BEFORE INSERT ON tag_record_trust
BEGIN
  SELECT RAISE(ABORT, 'record_trust_pending') WHERE NEW.approver IS NOT NULL;
  SELECT RAISE(ABORT, 'record_trust_epoch') WHERE NEW.epoch <> 1 + coalesce((
    SELECT max(epoch) FROM tag_record_trust WHERE org_id = NEW.org_id AND mode = NEW.mode
      AND audience = NEW.audience AND profile = NEW.profile AND approved_at IS NOT NULL
  ), 0);
END;

CREATE TRIGGER tag_record_trust_transition BEFORE UPDATE ON tag_record_trust
BEGIN
  SELECT RAISE(ABORT, 'record_trust_fixed') WHERE
    OLD.id <> NEW.id OR OLD.org_id <> NEW.org_id OR OLD.mode <> NEW.mode OR
    OLD.audience <> NEW.audience OR OLD.profile <> NEW.profile OR OLD.epoch <> NEW.epoch OR
    OLD.digest <> NEW.digest OR OLD.proposal <> NEW.proposal OR OLD.author <> NEW.author OR
    OLD.author_membership <> NEW.author_membership OR OLD.author_revision <> NEW.author_revision OR
    OLD.proposed_at <> NEW.proposed_at;
  SELECT RAISE(ABORT, 'record_trust_state') WHERE
    OLD.compromised_at IS NOT NULL OR NEW.approver IS NULL OR
    (OLD.approver IS NOT NULL AND (NEW.approver <> OLD.approver OR NEW.approved_at <> OLD.approved_at
      OR NEW.compromised_at IS NULL));
END;
