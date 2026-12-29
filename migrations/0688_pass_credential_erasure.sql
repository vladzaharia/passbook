-- Removing either half of an invitation also removes its other half. Check holds on both
-- passes, without extending the hold to an unrelated guest or to other account operations.
CREATE VIEW pass_erasure_holds AS
SELECT org_id,pass_id FROM retention_holds WHERE released_at IS NULL
UNION ALL
SELECT i.org_id,i.pass_id FROM admission_guest_invites i
JOIN admission_preselections a ON a.org_id=i.org_id AND a.mode=i.mode AND a.invite_id=i.id
JOIN retention_holds h ON h.org_id=a.org_id AND h.pass_id=a.pass_id AND h.released_at IS NULL
UNION ALL
SELECT a.org_id,a.pass_id FROM admission_preselections a
JOIN admission_guest_invites i ON i.org_id=a.org_id AND i.mode=a.mode AND i.id=a.invite_id
JOIN retention_holds h ON h.org_id=i.org_id AND h.pass_id=i.pass_id AND h.released_at IS NULL;

-- The denial list and exposure ledger still need the original binding and generation.
-- Close through the normal custody triggers first, then remove the private links.
CREATE TRIGGER carrier_retire_pass BEFORE DELETE ON passes
WHEN OLD.mode='test'
BEGIN
  UPDATE carrier_assignments SET closed_at=max(starts_at,coalesce(OLD.deleted_at,OLD.modified_at))
    WHERE org_id=OLD.org_id AND mode=OLD.mode AND closed_at IS NULL AND (
      id IN (SELECT assignment_id FROM credential_bindings WHERE org_id=OLD.org_id AND mode=OLD.mode AND pass_id=OLD.id)
      OR handoff_id IN (SELECT id FROM carrier_handoffs WHERE org_id=OLD.org_id AND mode=OLD.mode AND pass_id=OLD.id));
  DELETE FROM carrier_holder_actions WHERE org_id=OLD.org_id AND mode=OLD.mode AND pass_id=OLD.id;
  UPDATE carrier_assignments SET handoff_id=NULL,person_id=NULL,test_person_id=NULL,loan_ref=NULL,bearer_issue_id=NULL
    WHERE org_id=OLD.org_id AND mode=OLD.mode AND (
      handoff_id IN (SELECT id FROM carrier_handoffs WHERE org_id=OLD.org_id AND mode=OLD.mode AND pass_id=OLD.id)
      OR id IN (SELECT assignment_id FROM credential_bindings WHERE org_id=OLD.org_id AND mode=OLD.mode AND pass_id=OLD.id));
  UPDATE credential_bindings SET pass_id=NULL,subject_id=NULL
    WHERE org_id=OLD.org_id AND mode=OLD.mode AND pass_id=OLD.id;
END;

-- The receipt keeps the approval IDs, not the private sign-in proofs. The insert
-- triggers check each approval before posting the party and its lines.
CREATE TRIGGER admission_retire_party BEFORE DELETE ON passes
WHEN OLD.mode='test'
BEGIN
  SELECT RAISE(ABORT,'party evidence is held') WHERE EXISTS (
    SELECT 1 FROM pass_erasure_holds WHERE org_id=OLD.org_id AND pass_id=OLD.id);
  -- An invitation is one-use even if its guest ticket is erased first.
  DELETE FROM admission_preselections WHERE org_id=OLD.org_id AND mode=OLD.mode AND (
    pass_id=OLD.id OR invite_id IN (SELECT id FROM admission_guest_invites WHERE org_id=OLD.org_id AND mode=OLD.mode AND pass_id=OLD.id));
END;
CREATE TRIGGER admission_retire_invitation AFTER DELETE ON admission_preselections
WHEN OLD.invite_id IS NOT NULL
BEGIN
  DELETE FROM admission_guest_invites WHERE id=OLD.invite_id AND org_id=OLD.org_id AND mode=OLD.mode;
END;
