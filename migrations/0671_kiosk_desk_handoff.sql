-- The original private kiosk attempt stays bound to the ordinary beneficiary handoff.
CREATE TABLE kiosk_profile_desk_handoffs (
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode='test'),
  pass_id TEXT NOT NULL,
  challenge_id TEXT NOT NULL,
  attempt_id TEXT NOT NULL,
  PRIMARY KEY (org_id,mode,challenge_id),
  UNIQUE (org_id,mode,pass_id,challenge_id),
  FOREIGN KEY (org_id,mode,challenge_id) REFERENCES profile_desk_challenges(org_id,mode,id) ON DELETE CASCADE,
  FOREIGN KEY (org_id,mode,pass_id,attempt_id) REFERENCES profile_review_attempts(org_id,mode,pass_id,id) ON DELETE CASCADE
);
CREATE TRIGGER kiosk_profile_desk_handoff_scope BEFORE INSERT ON kiosk_profile_desk_handoffs
WHEN NOT EXISTS (
  SELECT 1 FROM profile_desk_challenges c JOIN profile_review_attempts a
    ON a.org_id=c.org_id AND a.mode=c.mode AND a.scanner_id=c.scanner_id AND a.session_id=c.session_id
  WHERE c.org_id=NEW.org_id AND c.mode=NEW.mode AND c.id=NEW.challenge_id
    AND a.id=NEW.attempt_id AND a.pass_id=NEW.pass_id AND a.action_id=c.action_id
    AND a.operation_key=c.admission_operation_key AND a.expires_at>=c.expires_at
)
BEGIN SELECT RAISE(ABORT, 'invalid kiosk desk handoff'); END;
CREATE TRIGGER kiosk_profile_desk_handoff_immutable BEFORE UPDATE ON kiosk_profile_desk_handoffs
BEGIN SELECT RAISE(ABORT, 'immutable kiosk desk handoff'); END;
CREATE TABLE kiosk_profile_desk_cases (
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode='test'),
  pass_id TEXT NOT NULL,
  case_id TEXT NOT NULL,
  challenge_id TEXT NOT NULL,
  presentation_id TEXT,
  basic_binding_id TEXT REFERENCES credential_bindings(id) ON DELETE CASCADE,
  CHECK ((presentation_id IS NULL) <> (basic_binding_id IS NULL)),
  PRIMARY KEY (org_id,mode,case_id),
  FOREIGN KEY (org_id,mode,pass_id,case_id) REFERENCES profile_desk_cases(org_id,mode,pass_id,id) ON DELETE CASCADE,
  FOREIGN KEY (org_id,mode,pass_id,challenge_id) REFERENCES kiosk_profile_desk_handoffs(org_id,mode,pass_id,challenge_id) ON DELETE CASCADE,
  FOREIGN KEY (presentation_id) REFERENCES scan_presentations(id) ON DELETE CASCADE
);
CREATE TRIGGER kiosk_profile_desk_case_scope BEFORE INSERT ON kiosk_profile_desk_cases
WHEN NOT EXISTS (
  SELECT 1 FROM profile_desk_cases c JOIN kiosk_profile_desk_handoffs h
    ON h.org_id=c.org_id AND h.mode=c.mode AND h.pass_id=c.pass_id
  JOIN profile_review_attempts a ON a.id=h.attempt_id AND a.org_id=c.org_id AND a.mode=c.mode AND a.pass_id=c.pass_id
  LEFT JOIN scan_presentations p ON p.id=NEW.presentation_id AND p.org_id=c.org_id AND p.mode=c.mode AND p.pass_id=c.pass_id
  WHERE c.org_id=NEW.org_id AND c.mode=NEW.mode AND c.id=NEW.case_id AND c.pass_id=NEW.pass_id
    AND h.challenge_id=NEW.challenge_id AND c.request_id=a.request_id AND c.relationship_id=a.relationship_id
    AND c.relationship_generation=a.relationship_generation AND c.action_id=a.action_id AND c.admission_operation_key=a.operation_key
    AND ((p.state='used' AND p.scanner_id=c.scanner_id AND p.session_id=c.session_id AND p.action_id=c.action_id
    AND p.operation_key=c.operation_key AND p.relationship_id=c.relationship_id AND p.relationship_generation=c.relationship_generation)
      OR EXISTS(SELECT 1 FROM credential_bindings b
        JOIN carrier_assignments ca ON ca.id=b.assignment_id AND ca.generation=b.assignment_generation AND ca.kind='registered' AND ca.closed_at IS NULL
        JOIN carriers carrier ON carrier.id=b.carrier_id AND carrier.profile='basic' AND carrier.custody_state='assigned'
        JOIN carrier_environments ce ON ce.id=b.credential_id AND ce.system='uid' AND ce.state='commissioned'
        JOIN profile_relationships rel ON rel.id=c.relationship_id AND rel.relationship_generation=c.relationship_generation AND rel.subject_id=b.subject_id AND rel.ended_at IS NULL
        JOIN profile_desk_proofs proof ON proof.id=c.proof_id AND proof.pass_id=c.pass_id AND proof.challenge_id=h.challenge_id AND proof.consumed_at=c.created_at
        WHERE b.id=NEW.basic_binding_id AND b.org_id=c.org_id AND b.mode=c.mode AND b.pass_id=c.pass_id AND b.state='active'
          AND b.owner_generation=a.owner_generation AND b.credential_generation=a.credential_generation))
)
BEGIN SELECT RAISE(ABORT, 'invalid kiosk desk case'); END;
CREATE TRIGGER kiosk_profile_desk_case_immutable BEFORE UPDATE ON kiosk_profile_desk_cases
BEGIN SELECT RAISE(ABORT, 'immutable kiosk desk case'); END;
CREATE TABLE kiosk_profile_card_views (
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode='test'),
  pass_id TEXT NOT NULL,
  view_id TEXT NOT NULL REFERENCES profile_card_views(id) ON DELETE CASCADE,
  presentation_id TEXT REFERENCES scan_presentations(id) ON DELETE CASCADE,
  basic_binding_id TEXT REFERENCES credential_bindings(id) ON DELETE CASCADE,
  CHECK ((presentation_id IS NULL) <> (basic_binding_id IS NULL)),
  PRIMARY KEY (org_id,mode,view_id)
);
CREATE TRIGGER kiosk_profile_card_view_scope BEFORE INSERT ON kiosk_profile_card_views
WHEN NOT EXISTS (
  SELECT 1 FROM profile_card_views v JOIN kiosk_profile_desk_cases k ON k.org_id=v.org_id AND k.mode=v.mode AND k.pass_id=v.pass_id AND k.case_id=v.case_id
  LEFT JOIN scan_presentations p ON p.id=NEW.presentation_id AND p.org_id=v.org_id AND p.mode=v.mode AND p.pass_id=v.pass_id
  LEFT JOIN scan_presentations original ON original.id=k.presentation_id AND original.org_id=k.org_id AND original.mode=k.mode AND original.pass_id=k.pass_id
  WHERE v.id=NEW.view_id AND v.org_id=NEW.org_id AND v.mode=NEW.mode AND v.pass_id=NEW.pass_id
    AND ((p.state='used' AND p.id<>original.id AND p.binding_id=original.binding_id AND p.binding_revision=original.binding_revision
    AND p.assignment_id=original.assignment_id AND p.assignment_generation=original.assignment_generation AND p.credential_id=original.credential_id
    AND p.credential_generation=original.credential_generation AND p.scanner_id=v.scanner_id AND p.session_id=v.session_id AND p.action_id=v.action_id)
      OR (k.basic_binding_id=NEW.basic_binding_id AND EXISTS(SELECT 1 FROM profile_card_details d
        JOIN credential_bindings b ON b.id=d.binding_id AND b.state='active' AND b.assignment_id=d.assignment_id AND b.assignment_generation=d.assignment_generation
        WHERE d.org_id=v.org_id AND d.mode=v.mode AND d.pass_id=v.pass_id AND d.id=v.record_id
          AND d.binding_id=k.basic_binding_id AND d.ended_at IS NULL)))
)
BEGIN SELECT RAISE(ABORT, 'invalid kiosk card view'); END;
CREATE TRIGGER kiosk_profile_card_view_immutable BEFORE UPDATE ON kiosk_profile_card_views
BEGIN SELECT RAISE(ABORT, 'immutable kiosk card view'); END;
CREATE INDEX kiosk_profile_desk_cases_fk_basic ON kiosk_profile_desk_cases (basic_binding_id);
CREATE INDEX kiosk_profile_card_views_fk_basic ON kiosk_profile_card_views (basic_binding_id);
