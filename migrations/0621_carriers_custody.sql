-- Issuer stock is empty on upgrade. A legacy tag does not establish ownership.
CREATE TABLE carriers (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode = 'test'),
  lot_id TEXT NOT NULL,
  inventory_ref TEXT NOT NULL CHECK (length(inventory_ref) = 64),
  profile TEXT NOT NULL CHECK (profile IN ('basic','sun')),
  custody_state TEXT NOT NULL CHECK (custody_state IN ('quarantined','commissioned','assigned','suspended','retired')),
  generation INTEGER NOT NULL DEFAULT 0 CHECK (typeof(generation) = 'integer' AND generation >= 0),
  created_at INTEGER NOT NULL,
  UNIQUE (org_id, mode, id),
  UNIQUE (org_id, mode, inventory_ref)
);

CREATE TABLE carrier_environments (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  carrier_id TEXT NOT NULL,
  slot INTEGER NOT NULL CHECK (slot = 1),
  system TEXT NOT NULL CHECK (system IN ('uid','sun')),
  program_id TEXT REFERENCES carrier_programs(id),
  tag_id TEXT NOT NULL REFERENCES nfc_tags(id),
  generation INTEGER NOT NULL DEFAULT 1 CHECK (generation > 0),
  state TEXT NOT NULL CHECK (state IN ('quarantined','commissioned','retired')),
  CHECK ((system = 'sun') = (program_id IS NOT NULL)),
  UNIQUE (org_id, mode, id),
  UNIQUE (org_id, mode, carrier_id, id),
  UNIQUE (org_id, mode, carrier_id, slot),
  UNIQUE (org_id, mode, tag_id),
  FOREIGN KEY (org_id, mode, carrier_id) REFERENCES carriers(org_id, mode, id) ON DELETE CASCADE
);
CREATE INDEX carrier_environments_program ON carrier_environments(program_id);

CREATE TRIGGER carrier_environment_evidence BEFORE INSERT ON carrier_environments
WHEN NOT EXISTS (
  SELECT 1 FROM carriers c JOIN nfc_tags t ON t.id = NEW.tag_id
  WHERE c.id = NEW.carrier_id AND c.org_id = NEW.org_id AND c.mode = NEW.mode
    AND t.tag_ref = c.inventory_ref AND t.org_id = c.org_id AND t.mode = c.mode AND t.system = NEW.system
    AND ((c.profile = 'basic' AND t.system = 'uid') OR (c.profile = 'sun' AND t.system = 'sun'))
    AND t.status = 'active' AND t.lost_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM tag_bindings b WHERE b.tag_id = t.id AND b.ended_at IS NULL)
    AND NEW.state = c.custody_state AND (NEW.state = 'quarantined' OR NEW.system = 'uid' OR EXISTS (
      SELECT 1 FROM carrier_programs j WHERE j.id = NEW.program_id AND j.state = 'commissioned'
        AND j.issuer_ref = c.org_id AND j.lot_ref = c.lot_id AND j.target_ref = c.inventory_ref
        AND NOT EXISTS (SELECT 1 FROM carrier_programs newer WHERE newer.prior_job_id = j.id)))
)
BEGIN SELECT RAISE(ABORT, 'carrier evidence mismatch'); END;
CREATE TRIGGER carrier_environment_immutable BEFORE UPDATE ON carrier_environments
BEGIN SELECT RAISE(ABORT, 'carrier environment is immutable'); END;

CREATE TRIGGER carrier_exclusive_tag BEFORE INSERT ON tag_bindings
WHEN EXISTS (SELECT 1 FROM carrier_environments e WHERE e.tag_id = NEW.tag_id)
BEGIN SELECT RAISE(ABORT, 'carrier requires custody'); END;

CREATE TABLE carrier_handoffs (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  carrier_id TEXT NOT NULL,
  pass_id TEXT NOT NULL,
  relationship_id TEXT NOT NULL,
  relationship_generation INTEGER NOT NULL,
  owner_generation INTEGER NOT NULL,
  credential_generation INTEGER NOT NULL,
  expected_generation INTEGER NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  FOREIGN KEY (org_id, mode, carrier_id) REFERENCES carriers(org_id, mode, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, mode, pass_id, relationship_id, relationship_generation)
    REFERENCES profile_relationships(org_id, mode, pass_id, id, relationship_generation) ON DELETE CASCADE
);
CREATE INDEX carrier_handoffs_target ON carrier_handoffs(org_id, mode, carrier_id, expected_generation);
CREATE TRIGGER carrier_handoff_once BEFORE UPDATE ON carrier_handoffs
WHEN OLD.used_at IS NOT NULL OR NEW.used_at IS NULL OR NEW.used_at >= OLD.expires_at
  OR OLD.id IS NOT NEW.id OR OLD.org_id IS NOT NEW.org_id OR OLD.mode IS NOT NEW.mode
  OR OLD.pass_id IS NOT NEW.pass_id OR OLD.carrier_id IS NOT NEW.carrier_id
  OR OLD.relationship_id IS NOT NEW.relationship_id OR OLD.relationship_generation IS NOT NEW.relationship_generation
  OR OLD.owner_generation IS NOT NEW.owner_generation OR OLD.credential_generation IS NOT NEW.credential_generation
  OR OLD.expected_generation IS NOT NEW.expected_generation OR OLD.token_hash IS NOT NEW.token_hash
  OR OLD.expires_at IS NOT NEW.expires_at
BEGIN SELECT RAISE(ABORT, 'handover can only be used once'); END;

CREATE TABLE carrier_assignments (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  carrier_id TEXT NOT NULL,
  generation INTEGER NOT NULL CHECK (generation > 0),
  kind TEXT NOT NULL CHECK (kind IN ('registered','loan','bearer')),
  handoff_id TEXT UNIQUE REFERENCES carrier_handoffs(id),
  person_id TEXT REFERENCES people(id),
  test_person_id TEXT,
  loan_ref TEXT,
  bearer_issue_id TEXT,
  starts_at INTEGER NOT NULL,
  ends_at INTEGER,
  closed_at INTEGER,
  CHECK (closed_at IS NULL OR closed_at >= starts_at),
  CHECK (ends_at IS NULL OR ends_at > starts_at),
  CHECK ((closed_at IS NOT NULL AND handoff_id IS NULL AND person_id IS NULL AND test_person_id IS NULL
           AND loan_ref IS NULL AND bearer_issue_id IS NULL)
      OR (kind = 'registered' AND handoff_id IS NOT NULL AND loan_ref IS NULL AND bearer_issue_id IS NULL AND ends_at IS NULL
           AND ((mode = 'test' AND test_person_id IS NOT NULL AND person_id IS NULL)
             OR (mode = 'live' AND person_id IS NOT NULL AND test_person_id IS NULL)))
      OR (kind = 'loan' AND handoff_id IS NULL AND loan_ref IS NOT NULL AND person_id IS NULL AND test_person_id IS NULL
           AND bearer_issue_id IS NULL AND ends_at IS NOT NULL)
      OR (kind = 'bearer' AND handoff_id IS NULL AND bearer_issue_id IS NOT NULL AND person_id IS NULL AND test_person_id IS NULL
           AND loan_ref IS NULL AND ends_at IS NOT NULL)),
  UNIQUE (org_id, mode, id, generation),
  UNIQUE (org_id, mode, carrier_id, id, generation),
  UNIQUE (org_id, mode, carrier_id, generation),
  FOREIGN KEY (org_id, mode, carrier_id) REFERENCES carriers(org_id, mode, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, mode, test_person_id) REFERENCES test_people(org_id, mode, id)
);
CREATE UNIQUE INDEX carrier_assignment_open ON carrier_assignments(org_id, mode, carrier_id)
  WHERE closed_at IS NULL;
CREATE INDEX carrier_assignment_holder ON carrier_assignments(org_id, mode, test_person_id, closed_at);
CREATE TRIGGER carrier_assignment_begin BEFORE INSERT ON carrier_assignments
WHEN NEW.closed_at IS NOT NULL OR NOT EXISTS (
  SELECT 1 FROM carriers c JOIN carrier_environments e ON e.carrier_id = c.id
    JOIN nfc_tags t ON t.id = e.tag_id
  WHERE c.id = NEW.carrier_id AND c.org_id = NEW.org_id AND c.mode = NEW.mode
    AND c.custody_state = 'commissioned' AND e.state = 'commissioned'
    AND t.status = 'active' AND t.lost_at IS NULL AND NEW.generation = c.generation + 1
    AND NOT EXISTS (SELECT 1 FROM tag_bindings b WHERE b.tag_id = t.id AND b.ended_at IS NULL)
    AND (NEW.kind <> 'registered' OR EXISTS (
      SELECT 1 FROM carrier_handoffs h JOIN profile_relationships r ON r.id = h.relationship_id
        JOIN subject_links l ON l.id = r.subject_link_id
      WHERE h.id = NEW.handoff_id AND h.carrier_id = c.id AND h.expected_generation = c.generation
        AND h.used_at = NEW.starts_at AND h.expires_at > NEW.starts_at AND r.ended_at IS NULL
        AND l.ended_at IS NULL AND l.test_person_id = NEW.test_person_id))
    AND (e.system = 'uid' OR NOT EXISTS (SELECT 1 FROM carrier_programs j WHERE j.prior_job_id = e.program_id))
)
BEGIN SELECT RAISE(ABORT, 'carrier is not available'); END;
CREATE TRIGGER carrier_assignment_started AFTER INSERT ON carrier_assignments
BEGIN
  UPDATE carriers SET custody_state = 'assigned', generation = NEW.generation
    WHERE org_id = NEW.org_id AND mode = NEW.mode AND id = NEW.carrier_id;
END;
CREATE TRIGGER carrier_assignment_end BEFORE UPDATE ON carrier_assignments
WHEN NEW.id <> OLD.id OR NEW.org_id <> OLD.org_id OR NEW.mode <> OLD.mode OR NEW.carrier_id <> OLD.carrier_id
 OR NEW.generation <> OLD.generation OR NEW.kind <> OLD.kind OR NEW.starts_at <> OLD.starts_at
 OR NEW.ends_at IS NOT OLD.ends_at OR NOT (
    (OLD.closed_at IS NULL AND NEW.closed_at IS NOT NULL AND NEW.handoff_id IS OLD.handoff_id
      AND NEW.person_id IS OLD.person_id AND NEW.test_person_id IS OLD.test_person_id
      AND NEW.loan_ref IS OLD.loan_ref AND NEW.bearer_issue_id IS OLD.bearer_issue_id)
    OR (OLD.closed_at IS NOT NULL AND NEW.closed_at IS OLD.closed_at AND NEW.handoff_id IS NULL
      AND (OLD.handoff_id IS NOT NULL OR OLD.loan_ref IS NOT NULL OR OLD.bearer_issue_id IS NOT NULL)
      AND NEW.person_id IS NULL AND NEW.test_person_id IS NULL AND NEW.loan_ref IS NULL AND NEW.bearer_issue_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM credential_bindings b WHERE b.assignment_id=OLD.id AND b.state='active'))
 )
BEGIN SELECT RAISE(ABORT, 'carrier assignment can only end'); END;

CREATE TABLE credential_bindings (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  carrier_id TEXT NOT NULL,
  assignment_id TEXT NOT NULL,
  assignment_generation INTEGER NOT NULL,
  credential_id TEXT NOT NULL,
  pass_id TEXT,
  subject_id TEXT,
  owner_generation INTEGER NOT NULL,
  credential_generation INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('active','ended')),
  CHECK (pass_id IS NOT NULL OR (state='ended' AND subject_id IS NULL)),
  UNIQUE (org_id, mode, id),
  FOREIGN KEY (org_id, mode, carrier_id, assignment_id, assignment_generation)
    REFERENCES carrier_assignments(org_id, mode, carrier_id, id, generation) ON DELETE CASCADE,
  FOREIGN KEY (org_id, mode, carrier_id, credential_id)
    REFERENCES carrier_environments(org_id, mode, carrier_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, mode, pass_id) REFERENCES passes(org_id, mode, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, mode, subject_id) REFERENCES credential_subjects(org_id, mode, id)
);
CREATE UNIQUE INDEX credential_binding_assignment ON credential_bindings(assignment_id);
CREATE UNIQUE INDEX credential_binding_active ON credential_bindings(org_id, mode, credential_id) WHERE state = 'active';
CREATE INDEX credential_bindings_pass ON credential_bindings(org_id, mode, pass_id, state);
CREATE TRIGGER credential_binding_authority BEFORE INSERT ON credential_bindings
WHEN NEW.state <> 'active' OR NOT EXISTS (
  SELECT 1 FROM carrier_assignments ca JOIN passes p ON p.id = NEW.pass_id
    JOIN carriers c ON c.id = ca.carrier_id
  WHERE ca.id = NEW.assignment_id AND ca.generation = NEW.assignment_generation AND ca.closed_at IS NULL
    AND c.custody_state = 'assigned' AND c.generation = ca.generation
    AND p.status = 'active' AND p.removed_at IS NULL AND p.deleted_at IS NULL AND p.test_data_quarantined = 0
    AND p.owner_generation = NEW.owner_generation AND p.credential_generation = NEW.credential_generation
    AND NOT EXISTS (SELECT 1 FROM pass_credential_transfers t WHERE t.pass_id = p.id AND t.state = 'pending')
    AND ((ca.kind = 'registered' AND EXISTS (
      SELECT 1 FROM profile_relationships r JOIN subject_links l ON l.id = r.subject_link_id
      JOIN carrier_handoffs h ON h.id = ca.handoff_id AND h.relationship_id = r.id
      WHERE h.owner_generation = p.owner_generation AND h.credential_generation = p.credential_generation
        AND r.pass_id = p.id AND r.subject_id = NEW.subject_id AND r.owner_generation = p.owner_generation
        AND l.test_person_id = ca.test_person_id AND r.ended_at IS NULL AND l.ended_at IS NULL))
      OR (ca.kind IN ('loan','bearer') AND NEW.subject_id IS NULL
        AND p.owner_user_id IS NULL AND p.holder_email IS NULL))
)
BEGIN SELECT RAISE(ABORT, 'carrier binding does not match assignment'); END;
CREATE TRIGGER credential_binding_end BEFORE UPDATE ON credential_bindings
WHEN NEW.state <> 'ended' OR NEW.id <> OLD.id OR NEW.org_id <> OLD.org_id OR NEW.mode <> OLD.mode
  OR NEW.carrier_id <> OLD.carrier_id OR NEW.assignment_id <> OLD.assignment_id
  OR NEW.assignment_generation <> OLD.assignment_generation OR NEW.credential_id <> OLD.credential_id
  OR NEW.owner_generation <> OLD.owner_generation OR NEW.credential_generation <> OLD.credential_generation
  OR NOT (
    (OLD.state = 'active' AND NEW.pass_id IS OLD.pass_id AND NEW.subject_id IS OLD.subject_id)
    OR (OLD.state = 'ended' AND OLD.pass_id IS NOT NULL AND NEW.pass_id IS NULL AND NEW.subject_id IS NULL
      AND EXISTS (SELECT 1 FROM carrier_assignments a WHERE a.id=OLD.assignment_id AND a.closed_at IS NOT NULL
        AND a.handoff_id IS NULL AND a.loan_ref IS NULL AND a.bearer_issue_id IS NULL))
  )
BEGIN SELECT RAISE(ABORT, 'credential binding can only end'); END;
CREATE TRIGGER credential_binding_assignment_end AFTER UPDATE OF closed_at ON carrier_assignments
BEGIN
  UPDATE credential_bindings SET state = 'ended' WHERE assignment_id = NEW.id AND state = 'active';
  UPDATE carriers SET custody_state = 'quarantined' WHERE id = NEW.carrier_id AND custody_state = 'assigned';
END;
CREATE TRIGGER credential_binding_pass_end AFTER UPDATE OF owner_generation, credential_generation, deleted_at ON passes
WHEN NEW.owner_generation IS NOT OLD.owner_generation OR NEW.credential_generation IS NOT OLD.credential_generation
  OR NEW.deleted_at IS NOT OLD.deleted_at
BEGIN
  UPDATE credential_bindings SET state = 'ended' WHERE pass_id = NEW.id AND state = 'active';
END;
CREATE TRIGGER credential_binding_relationship_end AFTER UPDATE OF ended_at ON profile_relationships
WHEN NEW.ended_at IS NOT NULL
BEGIN
  UPDATE credential_bindings SET state = 'ended'
    WHERE pass_id = NEW.pass_id AND subject_id = NEW.subject_id AND state = 'active';
END;

CREATE TRIGGER carrier_generation_guard BEFORE UPDATE ON carriers
WHEN NEW.id <> OLD.id OR NEW.org_id <> OLD.org_id OR NEW.mode <> OLD.mode
 OR NEW.lot_id <> OLD.lot_id OR NEW.inventory_ref <> OLD.inventory_ref OR NEW.profile <> OLD.profile
 OR NEW.created_at <> OLD.created_at OR NOT (
    (OLD.custody_state = 'commissioned' AND NEW.custody_state = 'assigned' AND NEW.generation = OLD.generation + 1
     AND EXISTS (SELECT 1 FROM carrier_assignments a WHERE a.carrier_id = NEW.id
       AND a.generation = NEW.generation AND a.closed_at IS NULL))
    OR (OLD.custody_state = 'assigned' AND NEW.custody_state = 'quarantined' AND NEW.generation = OLD.generation
      AND NOT EXISTS (SELECT 1 FROM carrier_assignments a WHERE a.carrier_id = NEW.id AND a.closed_at IS NULL)))
BEGIN SELECT RAISE(ABORT, 'invalid custody transition'); END;
