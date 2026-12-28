-- Test-only accounts may have no personal profile. A closed personal profile is a durable veto.
CREATE TRIGGER test_people_enrollment_privacy BEFORE INSERT ON test_people
WHEN NEW.status='active' AND EXISTS (
  SELECT 1 FROM people WHERE user_id=NEW.user_id AND status<>'active'
)
BEGIN SELECT RAISE(ABORT, 'test profile unavailable'); END;

CREATE TRIGGER test_people_reactivation_privacy BEFORE UPDATE OF status ON test_people
WHEN NEW.status='active' AND EXISTS (
  SELECT 1 FROM people WHERE user_id=NEW.user_id AND status<>'active'
)
BEGIN SELECT RAISE(ABORT, 'test profile unavailable'); END;
