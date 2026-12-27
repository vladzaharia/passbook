-- The first eligible required review opens the request. It never decides it.
CREATE TRIGGER profile_required_first_scan AFTER INSERT ON profile_review_attempts
WHEN NEW.mode='test' AND NEW.state='waiting'
BEGIN
  UPDATE profile_requests SET state='pending', revision=revision+1
  WHERE org_id=NEW.org_id AND mode=NEW.mode AND id=NEW.request_id AND pass_id=NEW.pass_id
    AND relationship_id=NEW.relationship_id AND relationship_generation=NEW.relationship_generation
    AND state='upcoming'
    AND EXISTS (
      SELECT 1 FROM pass_profile_policies pin
      WHERE pin.id=profile_requests.pass_policy_id AND pin.org_id=NEW.org_id AND pin.mode=NEW.mode
        AND pin.pass_id=NEW.pass_id AND pin.required=1 AND pin.action='check_in' AND pin.ask_at='first_scan'
    );
END;
