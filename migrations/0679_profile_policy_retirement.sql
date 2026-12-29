-- Retiring a pinned policy closes only its own published destinations in the same transaction.
CREATE TRIGGER profile_view_policy_retired AFTER UPDATE OF retired_at ON profile_sharing_policies
WHEN OLD.retired_at IS NULL AND NEW.retired_at IS NOT NULL
BEGIN
  UPDATE profile_view_outbox SET generation=generation+1,closed=1,applied_revision=NULL
  WHERE org_id=NEW.org_id AND mode=NEW.mode AND closed=0
    AND EXISTS (
      SELECT 1 FROM profile_requests request
      JOIN pass_profile_policies pin ON pin.id=request.pass_policy_id
        AND pin.org_id=request.org_id AND pin.mode=request.mode AND pin.pass_id=request.pass_id
      WHERE request.id=profile_view_outbox.request_id
        AND request.org_id=profile_view_outbox.org_id AND request.mode=profile_view_outbox.mode
        AND request.pass_id=profile_view_outbox.pass_id
        AND pin.org_id=NEW.org_id AND pin.mode=NEW.mode
        AND pin.policy_id=NEW.policy_id AND pin.policy_version=NEW.version
        AND pin.terms_json=NEW.terms_json
    );
END;
