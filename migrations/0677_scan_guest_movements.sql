-- An included guest has no pass. Keep its own staff-confirmed movement and the precise
-- visit the desk observed. A return opens the next visit against the original debit.
CREATE TABLE admission_guest_movements (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode='test'),
  scope_id TEXT NOT NULL,
  unit_id TEXT NOT NULL,
  visit_id TEXT NOT NULL REFERENCES admission_visits(id),
  direction TEXT NOT NULL CHECK(direction IN ('out','in')),
  scanner_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  staff_id TEXT NOT NULL,
  operation_key TEXT NOT NULL,
  recorded_at INTEGER NOT NULL,
  UNIQUE(visit_id,direction),
  UNIQUE(org_id,mode,scope_id,scanner_id,session_id,staff_id,operation_key),
  FOREIGN KEY(org_id,mode,scope_id,unit_id) REFERENCES admission_units(org_id,mode,scope_id,id)
);

-- The display and the write use the same latest visit, sponsor and original allowance.
-- A departure still clears a place after the sponsor leaves or the allowance expires.
CREATE VIEW admission_guest_current AS
SELECT line.org_id,line.mode,line.scope_id,line.unit_id,visit.id AS visit_id,visit.visit_no,
       visit.exit_id,visit.counted_from,visit.counted_until,sponsor.pass_id,
       line.ordinal - (party.entrant_count - party.included_count) AS guest_no,
       CASE WHEN e.archived_at IS NULL AND e.reentry=1 AND e.config_epoch=approval.event_generation
          AND p.status='active' AND p.removed_at IS NULL AND p.deleted_at IS NULL
          AND p.test_data_quarantined=0 AND p.profile_required=0
          AND p.owner_generation=approval.owner_generation
          AND p.lifecycle_generation=approval.lifecycle_generation
          AND p.credential_generation=approval.credential_generation
          AND r.ended_at IS NULL AND r.owner_generation=p.owner_generation
          AND EXISTS (SELECT 1 FROM subject_links link
            JOIN credential_subjects subject ON subject.id=link.subject_id AND subject.status='active'
            JOIN test_people person ON person.id=link.test_person_id AND person.status='active'
            JOIN users u ON u.id=person.user_id AND u.status='active'
            WHERE link.id=r.subject_link_id AND link.subject_id=r.subject_id AND link.ended_at IS NULL
              AND person.recovery_epoch=approval.recovery_epoch
              AND u.id=approval.user_id AND u.access_revision=approval.user_access_revision)
          AND EXISTS (SELECT 1 FROM admission_visits host WHERE host.unit_id=sponsor.id
            AND host.exit_id IS NULL)
          AND NOT EXISTS (SELECT 1 FROM pass_credential_transfers t WHERE t.pass_id=p.id AND t.state='pending')
          AND NOT EXISTS (SELECT 1 FROM admission_allocations a WHERE a.pass_id=p.id AND a.state='active')
          AND EXISTS (SELECT 1 FROM admission_capacity c WHERE c.org_id=line.org_id AND c.mode=line.mode
            AND c.scope_id=line.scope_id AND c.dimension='places' AND c.committed+c.delegated<c.maximum)
       THEN min(e.closes_at,allowance.until_ms) END AS return_until
FROM admission_party_lines line
JOIN admission_parties party ON party.id=line.party_id AND party.scope_id=line.scope_id
  AND party.org_id=line.org_id AND party.mode=line.mode
JOIN admission_units guest ON guest.id=line.unit_id AND guest.scope_id=line.scope_id
  AND guest.source='included' AND guest.sponsor_unit_id=party.id
JOIN admission_units sponsor ON sponsor.id=guest.sponsor_unit_id AND sponsor.source='pass'
JOIN admission_visits visit ON visit.unit_id=guest.id AND visit.scope_id=line.scope_id
  AND visit.visit_no=(SELECT max(v.visit_no) FROM admission_visits v WHERE v.unit_id=guest.id)
JOIN admission_preselections approval ON approval.id=party.preselection_id AND approval.consumed_by=party.id
  AND approval.pass_id=sponsor.pass_id AND approval.role='member'
JOIN admission_unit_debits debit ON debit.unit_id=guest.id AND debit.allowance_id=approval.allowance_id
JOIN membership_allowances allowance ON allowance.id=debit.allowance_id AND allowance.scope_id=line.scope_id
JOIN membership_admission_rules rule ON rule.id=allowance.rule_id AND rule.sponsor_pass_id=sponsor.pass_id
JOIN scan_events e ON e.id=line.scope_id AND e.mode=line.mode AND e.org_id=line.org_id
JOIN passes p ON p.id=sponsor.pass_id AND p.org_id=line.org_id AND p.mode=line.mode
JOIN scan_event_templates t ON t.event_id=e.id AND t.template_id=p.template_id
JOIN profile_relationships r ON r.id=approval.relationship_id AND r.pass_id=p.id
  AND r.relationship_generation=approval.relationship_generation
WHERE line.role='included' AND line.mode='test';

CREATE TRIGGER admission_guest_move_check BEFORE INSERT ON admission_guest_movements
WHEN NOT EXISTS (SELECT 1 FROM admission_guest_current v
  WHERE v.org_id=NEW.org_id AND v.mode=NEW.mode AND v.scope_id=NEW.scope_id
    AND v.unit_id=NEW.unit_id AND v.visit_id=NEW.visit_id AND v.counted_from<=NEW.recorded_at
    AND ((NEW.direction='out' AND v.exit_id IS NULL)
      OR (NEW.direction='in' AND v.exit_id IS NOT NULL AND v.counted_until<=NEW.recorded_at
        AND v.return_until>NEW.recorded_at)))
BEGIN SELECT RAISE(ABORT,'included guest visit changed'); END;

CREATE TRIGGER admission_guest_move_out AFTER INSERT ON admission_guest_movements
WHEN NEW.direction='out'
BEGIN
  UPDATE admission_visits SET exit_id=NEW.id,counted_until=NEW.recorded_at
    WHERE id=NEW.visit_id AND unit_id=NEW.unit_id AND exit_id IS NULL;
  SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'included guest visit changed') END;
END;
CREATE TRIGGER admission_guest_move_in AFTER INSERT ON admission_guest_movements
WHEN NEW.direction='in'
BEGIN
  INSERT INTO admission_visits(id,org_id,mode,scope_id,unit_id,visit_no,entry_id,counted_from)
    SELECT NEW.id,NEW.org_id,NEW.mode,NEW.scope_id,NEW.unit_id,v.visit_no+1,NEW.id,NEW.recorded_at
    FROM admission_visits v WHERE v.id=NEW.visit_id AND v.unit_id=NEW.unit_id;
  SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'included guest visit changed') END;
END;
CREATE TRIGGER admission_guest_move_immutable BEFORE UPDATE ON admission_guest_movements
BEGIN SELECT RAISE(ABORT,'guest movement evidence is immutable'); END;
CREATE TRIGGER admission_guest_move_retention BEFORE DELETE ON admission_guest_movements
WHEN NOT EXISTS (SELECT 1 FROM orgs o WHERE o.id = OLD.org_id AND o.status = 'deleted'
  AND o.purge_started_at IS NOT NULL AND o.purge_voided_at IS NOT NULL AND o.purged_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.org_id = o.id AND h.released_at IS NULL))
BEGIN SELECT RAISE(ABORT,'guest movement evidence cannot be removed'); END;
