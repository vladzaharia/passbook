ALTER TABLE passes ADD COLUMN profile_first_use INTEGER NOT NULL DEFAULT 0 CHECK(profile_first_use IN (0,1));
UPDATE passes SET profile_first_use=1 WHERE id IN (
  SELECT pass_id FROM pass_profile_policies WHERE required=0 AND (ask_at='first_scan' OR json_extract(terms_json,'$.purpose')='visit_receipt'));
CREATE TRIGGER profile_first_use_pin AFTER INSERT ON pass_profile_policies
WHEN NEW.required=0 AND (NEW.ask_at='first_scan' OR json_extract(NEW.terms_json,'$.purpose')='visit_receipt')
BEGIN
  UPDATE passes SET profile_first_use=1 WHERE id=NEW.pass_id AND org_id=NEW.org_id AND mode=NEW.mode
    AND profile_first_use=0;
END;
CREATE TRIGGER profile_first_use_fence BEFORE UPDATE OF profile_first_use ON passes
WHEN NEW.profile_first_use<>OLD.profile_first_use AND (NEW.profile_first_use<>1 OR NOT EXISTS(
  SELECT 1 FROM pass_profile_policies t WHERE t.org_id=OLD.org_id AND t.mode=OLD.mode
    AND t.pass_id=OLD.id AND t.required=0 AND (t.ask_at='first_scan' OR json_extract(t.terms_json,'$.purpose')='visit_receipt')))
BEGIN SELECT RAISE(ABORT,'first use marker is immutable'); END;

CREATE TABLE profile_first_uses (
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode='test'),
  pass_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  scan_id TEXT NOT NULL,
  policy_epoch INTEGER NOT NULL,
  subject_id TEXT NOT NULL,
  relationship_id TEXT NOT NULL,
  relationship_generation INTEGER NOT NULL,
  owner_generation INTEGER NOT NULL,
  credential_generation INTEGER NOT NULL,
  lifecycle_generation INTEGER NOT NULL,
  profile_revision INTEGER NOT NULL,
  recovery_epoch INTEGER NOT NULL,
  user_access_revision INTEGER NOT NULL,
  family_id TEXT NOT NULL,
  recipient_id TEXT NOT NULL,
  action TEXT NOT NULL,
  decision_id TEXT,
  committed_at INTEGER NOT NULL,
  cancelled_at INTEGER,
  -- Display-only routing for a pending receipt. No pass, user or visit ID appears in the QR.
  receipt_locator TEXT NOT NULL UNIQUE DEFAULT (lower(hex(randomblob(16)))),
  PRIMARY KEY(org_id,mode,pass_id,request_id),
  UNIQUE(org_id,mode,scan_id,subject_id,recipient_id,family_id,action),
  FOREIGN KEY(org_id,mode,pass_id,request_id) REFERENCES profile_requests(org_id,mode,pass_id,id) ON DELETE CASCADE,
  FOREIGN KEY(org_id,mode,pass_id,relationship_id,relationship_generation)
    REFERENCES profile_relationships(org_id,mode,pass_id,id,relationship_generation) ON DELETE CASCADE
);
CREATE INDEX profile_first_use_scan ON profile_first_uses(org_id,mode,scan_id);
CREATE INDEX profile_first_use_backlog ON profile_first_uses(committed_at,request_id) WHERE cancelled_at IS NULL;
CREATE TABLE profile_deliveries (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode='test'),
  pass_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  scan_id TEXT NOT NULL,
  decision_id TEXT NOT NULL,
  decision_revision INTEGER NOT NULL,
  check_revision INTEGER NOT NULL,
  field_version TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('queued','captured','cancelled','uncertain')),
  created_at INTEGER NOT NULL,
  finished_at INTEGER,
  CHECK((status='queued')=(finished_at IS NULL)),
  UNIQUE(org_id,mode,pass_id,request_id),
  FOREIGN KEY(org_id,mode,pass_id,request_id) REFERENCES profile_first_uses(org_id,mode,pass_id,request_id) ON DELETE CASCADE,
  FOREIGN KEY(org_id,mode,pass_id,request_id,decision_id)
    REFERENCES profile_decisions(org_id,mode,pass_id,request_id,id) ON DELETE CASCADE
);

-- A qualifying success is defined by the winning grant, not the order of a queued job, a
-- device's clock or a resolve. Unanswered optional requests cannot hold up that grant.
CREATE TRIGGER profile_first_use_winner AFTER UPDATE OF state ON scans
WHEN OLD.state='pending' AND NEW.state='done' AND NEW.outcome='ok' AND NEW.action_kind='check_in'
  AND NEW.direction IS NOT 'out' AND NEW.mode='test' AND NEW.undone_by IS NULL
  AND EXISTS(SELECT 1 FROM passes p WHERE p.id=NEW.pass_id AND p.profile_first_use=1)
BEGIN
  INSERT INTO profile_first_uses(org_id,mode,pass_id,request_id,scan_id,policy_epoch,subject_id,
    relationship_id,relationship_generation,owner_generation,credential_generation,lifecycle_generation,
    profile_revision,recovery_epoch,user_access_revision,family_id,recipient_id,action,decision_id,committed_at)
  SELECT q.org_id,q.mode,q.pass_id,q.id,NEW.id,e.epoch,r.subject_id,r.id,r.relationship_generation,
    p.owner_generation,p.credential_generation,p.lifecycle_generation,person.profile_revision,
    person.recovery_epoch,u.access_revision,t.family_id,json_extract(t.terms_json,'$.recipientId'),
    t.action,d.id,NEW.at
  FROM profile_requests q JOIN pass_profile_policies t ON t.id=q.pass_policy_id AND t.pass_id=q.pass_id
    AND t.org_id=q.org_id AND t.mode=q.mode AND t.required=0 AND (t.ask_at='first_scan' OR json_extract(t.terms_json,'$.purpose')='visit_receipt') AND t.action=NEW.action_kind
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
  WHERE q.org_id=NEW.org_id AND q.mode=NEW.mode AND q.pass_id=NEW.pass_id
    -- Suppression stops new offers. An existing approval belongs to its own request.
    AND ((q.state='upcoming' AND COALESCE(c.suppressed,0)=0) OR (q.state='approved' AND d.id IS NOT NULL))
    AND (t.ask_at='first_scan' OR (q.state='approved' AND d.created_at<=NEW.at
      AND d.created_at+1000*json_extract(t.terms_json,'$.durationSeconds')>NEW.at))
    AND (SELECT count(*) FROM profile_relationships x WHERE x.pass_id=p.id AND x.ended_at IS NULL)=1
    AND NOT EXISTS(SELECT 1 FROM pass_credential_transfers x WHERE x.pass_id=p.id AND x.state='pending')
  ON CONFLICT DO NOTHING;
  UPDATE profile_requests SET state='pending',revision=revision+1
    WHERE state='upcoming' AND org_id=NEW.org_id AND mode=NEW.mode AND pass_id=NEW.pass_id
      AND id IN (SELECT request_id FROM profile_first_uses WHERE scan_id=NEW.id);
END;
CREATE TRIGGER profile_first_use_reversal AFTER UPDATE OF undone_by ON scans
WHEN NEW.undone_by IS NOT NULL AND OLD.undone_by IS NULL
BEGIN
  UPDATE profile_first_uses SET cancelled_at=NEW.undone_at WHERE scan_id=NEW.id AND cancelled_at IS NULL;
  UPDATE profile_deliveries SET status='cancelled',finished_at=NEW.undone_at
    WHERE scan_id=NEW.id AND status='queued';
END;
CREATE TRIGGER profile_first_use_refusal AFTER UPDATE OF state ON profile_requests
WHEN NEW.state IN ('declined','withdrawn','expired')
BEGIN
  UPDATE profile_first_uses SET cancelled_at=COALESCE((SELECT max(created_at) FROM profile_decisions WHERE request_id=NEW.id), NEW.created_at)
    WHERE request_id=NEW.id AND cancelled_at IS NULL;
  UPDATE profile_deliveries SET status='cancelled',finished_at=max(created_at,NEW.created_at)
    WHERE request_id=NEW.id AND status='queued';
END;
