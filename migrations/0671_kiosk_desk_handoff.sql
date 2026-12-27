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
  presentation_id TEXT NOT NULL,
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
  JOIN scan_presentations p ON p.id=NEW.presentation_id AND p.org_id=c.org_id AND p.mode=c.mode AND p.pass_id=c.pass_id
  WHERE c.org_id=NEW.org_id AND c.mode=NEW.mode AND c.id=NEW.case_id AND c.pass_id=NEW.pass_id
    AND h.challenge_id=NEW.challenge_id AND c.request_id=a.request_id AND c.relationship_id=a.relationship_id
    AND c.relationship_generation=a.relationship_generation AND c.action_id=a.action_id AND c.admission_operation_key=a.operation_key
    AND p.state='used' AND p.scanner_id=c.scanner_id AND p.session_id=c.session_id AND p.action_id=c.action_id
    AND p.operation_key=c.operation_key AND p.relationship_id=c.relationship_id AND p.relationship_generation=c.relationship_generation
)
BEGIN SELECT RAISE(ABORT, 'invalid kiosk desk case'); END;
CREATE TRIGGER kiosk_profile_desk_case_immutable BEFORE UPDATE ON kiosk_profile_desk_cases
BEGIN SELECT RAISE(ABORT, 'immutable kiosk desk case'); END;
CREATE TABLE kiosk_profile_card_views (
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode='test'),
  pass_id TEXT NOT NULL,
  view_id TEXT NOT NULL REFERENCES profile_card_views(id) ON DELETE CASCADE,
  presentation_id TEXT NOT NULL REFERENCES scan_presentations(id) ON DELETE CASCADE,
  PRIMARY KEY (org_id,mode,view_id)
);
CREATE TRIGGER kiosk_profile_card_view_scope BEFORE INSERT ON kiosk_profile_card_views
WHEN NOT EXISTS (
  SELECT 1 FROM profile_card_views v JOIN kiosk_profile_desk_cases k ON k.org_id=v.org_id AND k.mode=v.mode AND k.pass_id=v.pass_id AND k.case_id=v.case_id
  JOIN scan_presentations p ON p.id=NEW.presentation_id AND p.org_id=v.org_id AND p.mode=v.mode AND p.pass_id=v.pass_id
  JOIN scan_presentations original ON original.id=k.presentation_id AND original.org_id=k.org_id AND original.mode=k.mode AND original.pass_id=k.pass_id
  WHERE v.id=NEW.view_id AND v.org_id=NEW.org_id AND v.mode=NEW.mode AND v.pass_id=NEW.pass_id
    AND p.state='used' AND p.id<>original.id AND p.binding_id=original.binding_id AND p.binding_revision=original.binding_revision
    AND p.assignment_id=original.assignment_id AND p.assignment_generation=original.assignment_generation AND p.credential_id=original.credential_id
    AND p.credential_generation=original.credential_generation AND p.scanner_id=v.scanner_id AND p.session_id=v.session_id AND p.action_id=v.action_id
)
BEGIN SELECT RAISE(ABORT, 'invalid kiosk card view'); END;
CREATE TRIGGER kiosk_profile_card_view_immutable BEFORE UPDATE ON kiosk_profile_card_views
BEGIN SELECT RAISE(ABORT, 'immutable kiosk card view'); END;
