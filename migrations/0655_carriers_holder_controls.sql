-- One preference per Test person. Its revision survives clearing a lost or returned assignment.
CREATE UNIQUE INDEX carrier_assignment_customer ON carrier_assignments(org_id,mode,test_person_id,id,generation);
CREATE TABLE person_card_preferences (
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode='test'),
  profile_id TEXT NOT NULL,
  assignment_id TEXT,
  assignment_generation INTEGER,
  revision INTEGER NOT NULL CHECK(revision>0),
  PRIMARY KEY(org_id,mode,profile_id),
  CHECK((assignment_id IS NULL)=(assignment_generation IS NULL)),
  FOREIGN KEY(org_id,mode,profile_id) REFERENCES test_people(org_id,mode,id) ON DELETE CASCADE,
  FOREIGN KEY(org_id,mode,profile_id,assignment_id,assignment_generation)
    REFERENCES carrier_assignments(org_id,mode,test_person_id,id,generation)
);
CREATE TRIGGER card_preference_edit BEFORE UPDATE ON person_card_preferences
WHEN NEW.org_id<>OLD.org_id OR NEW.mode<>OLD.mode OR NEW.profile_id<>OLD.profile_id
  OR NEW.revision<>OLD.revision+1
BEGIN SELECT RAISE(ABORT,'card preference changed'); END;
CREATE TRIGGER card_preference_clear AFTER UPDATE OF state ON credential_bindings
WHEN NEW.state='ended'
BEGIN
  UPDATE person_card_preferences SET assignment_id=NULL,assignment_generation=NULL,revision=revision+1
    WHERE org_id=NEW.org_id AND mode=NEW.mode AND assignment_id=NEW.assignment_id
      AND assignment_generation=NEW.assignment_generation;
  UPDATE tag_record_issues SET state='revoked',signature=NULL
    WHERE org_id=NEW.org_id AND mode=NEW.mode AND binding_id=NEW.id AND state IN ('reserved','signed');
END;
CREATE TRIGGER card_preference_lost AFTER UPDATE OF lost_at,status ON nfc_tags
WHEN NEW.lost_at IS NOT NULL OR NEW.status<>'active'
BEGIN
  UPDATE carrier_assignments SET closed_at=max(starts_at,coalesce(NEW.lost_at,starts_at))
    WHERE closed_at IS NULL AND org_id=NEW.org_id AND mode=NEW.mode
      AND carrier_id IN (SELECT carrier_id FROM carrier_environments WHERE tag_id=NEW.id);
END;

CREATE TABLE carrier_holder_actions (
  id TEXT NOT NULL PRIMARY KEY,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode='test'),
  profile_id TEXT NOT NULL,
  pass_id TEXT NOT NULL,
  assignment_id TEXT NOT NULL,
  generation INTEGER NOT NULL,
  binding_id TEXT NOT NULL,
  expected_revision INTEGER NOT NULL CHECK(expected_revision>=0),
  operation TEXT NOT NULL CHECK(operation IN ('primary','lost','unbind','return','replace')),
  replacement_id TEXT,
  created_at INTEGER NOT NULL,
  CHECK((operation='replace')=(replacement_id IS NOT NULL)),
  FOREIGN KEY(org_id,mode,profile_id,assignment_id,generation)
    REFERENCES carrier_assignments(org_id,mode,test_person_id,id,generation),
  FOREIGN KEY(org_id,mode,binding_id) REFERENCES credential_bindings(org_id,mode,id),
  FOREIGN KEY(org_id,mode,pass_id) REFERENCES passes(org_id,mode,id)
);
CREATE UNIQUE INDEX carrier_holder_once ON carrier_holder_actions(org_id,mode,assignment_id)
  WHERE operation<>'primary';
CREATE TRIGGER carrier_holder_action BEFORE INSERT ON carrier_holder_actions
WHEN NOT EXISTS (
  SELECT 1 FROM credential_bindings b JOIN carrier_assignments a ON a.id=b.assignment_id
  JOIN carriers c ON c.id=a.carrier_id AND c.custody_state='assigned' AND c.generation=a.generation
  JOIN carrier_environments e ON e.id=b.credential_id AND e.state='commissioned'
  JOIN nfc_tags t ON t.id=e.tag_id AND t.status='active' AND t.lost_at IS NULL
  JOIN passes p ON p.id=b.pass_id AND p.owner_generation=b.owner_generation
    AND p.credential_generation=b.credential_generation AND p.status='active'
    AND p.test_data_quarantined=0 AND p.deleted_at IS NULL AND p.removed_at IS NULL
  JOIN profile_relationships r ON r.pass_id=p.id AND r.owner_generation=p.owner_generation
    AND r.subject_id=b.subject_id AND r.ended_at IS NULL
  JOIN subject_links l ON l.id=r.subject_link_id AND l.ended_at IS NULL AND l.test_person_id=a.test_person_id
  JOIN test_people person ON person.id=l.test_person_id AND person.status='active'
  WHERE b.org_id=NEW.org_id AND b.mode=NEW.mode AND b.id=NEW.binding_id AND b.state='active'
    AND b.pass_id=NEW.pass_id AND a.id=NEW.assignment_id AND a.generation=NEW.generation
    AND a.kind='registered' AND a.closed_at IS NULL AND a.test_person_id=NEW.profile_id
    AND NEW.created_at>=a.starts_at
    AND NOT EXISTS(SELECT 1 FROM pass_credential_transfers transfer WHERE transfer.pass_id=p.id AND transfer.state='pending')
    AND NEW.expected_revision=coalesce((SELECT revision FROM person_card_preferences pref
      WHERE pref.org_id=NEW.org_id AND pref.mode=NEW.mode AND pref.profile_id=NEW.profile_id),0)
    AND (NEW.replacement_id IS NULL OR EXISTS(
      SELECT 1 FROM credential_bindings next JOIN carrier_assignments candidate ON candidate.id=next.assignment_id
      WHERE candidate.id=NEW.replacement_id AND candidate.test_person_id=NEW.profile_id
        AND candidate.closed_at IS NULL AND candidate.starts_at=NEW.created_at
        AND next.org_id=b.org_id AND next.mode=b.mode AND next.pass_id=b.pass_id
        AND next.subject_id=b.subject_id AND next.state='active' AND next.id<>b.id)))
BEGIN SELECT RAISE(ABORT,'card control changed'); END;
CREATE TRIGGER carrier_holder_primary AFTER INSERT ON carrier_holder_actions
WHEN NEW.operation='primary'
BEGIN
  INSERT INTO person_card_preferences(org_id,mode,profile_id,assignment_id,assignment_generation,revision)
    VALUES(NEW.org_id,NEW.mode,NEW.profile_id,NEW.assignment_id,NEW.generation,1)
    ON CONFLICT(org_id,mode,profile_id) DO UPDATE SET assignment_id=excluded.assignment_id,
      assignment_generation=excluded.assignment_generation,revision=person_card_preferences.revision+1;
END;
CREATE TRIGGER carrier_holder_end AFTER INSERT ON carrier_holder_actions
WHEN NEW.operation<>'primary'
BEGIN
  UPDATE carrier_assignments SET closed_at=NEW.created_at
    WHERE org_id=NEW.org_id AND mode=NEW.mode AND id=NEW.assignment_id AND generation=NEW.generation AND closed_at IS NULL;
  SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'card control changed') END;
  UPDATE nfc_tags SET lost_at=NEW.created_at,lost_by=(SELECT user_id FROM test_people WHERE id=NEW.profile_id)
    WHERE NEW.operation='lost' AND id=(
    SELECT e.tag_id FROM credential_bindings b JOIN carrier_environments e ON e.id=b.credential_id
    WHERE b.id=NEW.binding_id);
END;
CREATE TRIGGER carrier_holder_immutable BEFORE UPDATE ON carrier_holder_actions
BEGIN SELECT RAISE(ABORT,'card control immutable'); END;
