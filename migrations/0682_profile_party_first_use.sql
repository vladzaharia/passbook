-- The scan is the parent commit. Only an independently approved guest's own
-- first visit can qualify their optional request. Included units have no pass.
ALTER TABLE profile_first_uses ADD COLUMN guest_unit_id TEXT;

CREATE TRIGGER profile_party_first_use_immutable
BEFORE UPDATE OF guest_unit_id,scan_id,pass_id,request_id,org_id,mode ON profile_first_uses
WHEN OLD.guest_unit_id IS NOT NULL OR NEW.guest_unit_id IS NOT NULL
BEGIN SELECT RAISE(ABORT,'guest visit evidence is immutable'); END;

CREATE TRIGGER profile_party_first_use AFTER INSERT ON admission_party_lines
WHEN NEW.mode='test' AND NEW.role='guest'
BEGIN
  INSERT INTO profile_first_uses(org_id,mode,pass_id,request_id,scan_id,policy_epoch,subject_id,
    relationship_id,relationship_generation,owner_generation,credential_generation,lifecycle_generation,
    profile_revision,recovery_epoch,user_access_revision,family_id,recipient_id,action,decision_id,committed_at,guest_unit_id)
  SELECT q.org_id,q.mode,q.pass_id,q.id,NEW.party_id,e.epoch,r.subject_id,r.id,r.relationship_generation,
    p.owner_generation,p.credential_generation,p.lifecycle_generation,person.profile_revision,
    person.recovery_epoch,u.access_revision,t.family_id,json_extract(t.terms_json,'$.recipientId'),
    t.action,d.id,scan.at,NEW.unit_id
  FROM admission_parties party
  JOIN scans scan ON scan.org_id=party.org_id AND scan.mode=party.mode AND scan.id=party.id
    AND scan.event_id=party.scope_id AND scan.session_id=party.session_id AND scan.scanner_id=party.scanner_id
    AND scan.idempotency_key=party.operation_key AND scan.state='done' AND scan.outcome='ok'
    AND scan.action_kind='check_in' AND scan.direction='in' AND scan.undone_by IS NULL
  JOIN admission_units unit ON unit.org_id=party.org_id AND unit.mode=party.mode AND unit.scope_id=party.scope_id
    AND unit.id=NEW.unit_id AND unit.source='pass' AND unit.pass_id<>scan.pass_id
  JOIN admission_visits visit ON visit.org_id=unit.org_id AND visit.mode=unit.mode AND visit.scope_id=unit.scope_id
    AND visit.unit_id=unit.id AND visit.entry_id=unit.id AND visit.visit_no=1 AND visit.exit_id IS NULL
  JOIN admission_preselections approval ON approval.org_id=unit.org_id AND approval.mode=unit.mode AND approval.scope_id=unit.scope_id
    AND approval.id=NEW.approval_id AND approval.role='guest' AND approval.pass_id=unit.pass_id
    AND approval.consumed_by=party.id AND approval.operation_key=party.operation_key
    AND approval.scanner_id=party.scanner_id AND approval.session_id=party.session_id
  JOIN profile_requests q ON q.org_id=unit.org_id AND q.mode=unit.mode AND q.pass_id=unit.pass_id
  JOIN pass_profile_policies t ON t.id=q.pass_policy_id AND t.pass_id=q.pass_id
    AND t.org_id=q.org_id AND t.mode=q.mode AND t.required=0 AND (t.ask_at='first_scan' OR json_extract(t.terms_json,'$.purpose')='visit_receipt') AND t.action=scan.action_kind
  JOIN profile_sharing_policies policy ON policy.org_id=t.org_id AND policy.mode=t.mode AND policy.policy_id=t.policy_id
    AND policy.version=t.policy_version AND policy.terms_json=t.terms_json AND policy.retired_at IS NULL
  JOIN pass_profile_policy_epochs e ON e.pass_id=q.pass_id
  JOIN passes p ON p.id=q.pass_id AND p.org_id=q.org_id AND p.mode=q.mode AND p.status='active'
    AND p.deleted_at IS NULL AND p.removed_at IS NULL AND p.test_data_quarantined=0
  JOIN profile_relationships r ON r.id=q.relationship_id AND r.relationship_generation=q.relationship_generation
    AND r.pass_id=p.id AND r.owner_generation=p.owner_generation AND r.ended_at IS NULL
  JOIN subject_links l ON l.id=r.subject_link_id AND l.subject_id=r.subject_id AND l.ended_at IS NULL
  JOIN credential_subjects subject ON subject.id=r.subject_id AND subject.status='active'
  JOIN test_people person ON person.id=l.test_person_id AND person.status='active'
  JOIN users u ON u.id=person.user_id AND u.status='active'
  LEFT JOIN profile_checks c ON c.org_id=q.org_id AND c.mode=q.mode AND c.subject_id=r.subject_id
    AND c.family_id=t.family_id AND c.recipient_id=json_extract(t.terms_json,'$.recipientId') AND c.action=t.action
  LEFT JOIN profile_decisions d ON d.request_id=q.id AND d.operation='accept' AND COALESCE(d.beneficiary_user_id,d.actor_user_id)=u.id
    AND d.request_revision=q.revision AND d.check_revision<=c.revision
  WHERE party.org_id=NEW.org_id AND party.mode=NEW.mode AND party.scope_id=NEW.scope_id AND party.id=NEW.party_id
    AND p.profile_first_use=1 AND p.profile_required=0
    AND approval.relationship_id=r.id AND approval.relationship_generation=r.relationship_generation
    AND approval.user_id=u.id AND approval.user_access_revision=u.access_revision
    AND approval.owner_generation=p.owner_generation AND approval.credential_generation=p.credential_generation
    AND approval.lifecycle_generation=p.lifecycle_generation AND approval.profile_revision=person.profile_revision
    AND approval.recovery_epoch=person.recovery_epoch
    -- Suppression stops new offers. An existing approval belongs to its own request.
    AND ((q.state='upcoming' AND COALESCE(c.suppressed,0)=0) OR (q.state='approved' AND d.id IS NOT NULL))
    AND (t.ask_at='first_scan' OR (q.state='approved' AND d.created_at<=scan.at
      AND d.created_at+1000*json_extract(t.terms_json,'$.durationSeconds')>scan.at))
    AND (SELECT count(*) FROM profile_relationships x WHERE x.pass_id=p.id AND x.ended_at IS NULL)=1
    AND NOT EXISTS(SELECT 1 FROM pass_credential_transfers x WHERE x.pass_id=p.id AND x.state='pending')
  ON CONFLICT DO NOTHING;
  UPDATE profile_requests SET state='pending',revision=revision+1
    WHERE state='upcoming' AND org_id=NEW.org_id AND mode=NEW.mode
      AND id IN (SELECT request_id FROM profile_first_uses
        WHERE org_id=NEW.org_id AND mode=NEW.mode AND scan_id=NEW.party_id AND guest_unit_id=NEW.unit_id);
END;
