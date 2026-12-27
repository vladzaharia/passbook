-- Each access event is insertion-only, with no private values or replayable authority.
ALTER TABLE profile_access_events ADD COLUMN use_kind TEXT NOT NULL DEFAULT 'once'
  CHECK(use_kind IN ('once','ongoing','refresh'));
ALTER TABLE profile_access_events ADD COLUMN viewer_receipt TEXT;
ALTER TABLE profile_access_events ADD COLUMN profile_revision INTEGER NOT NULL DEFAULT 0 CHECK(profile_revision>=0);
CREATE UNIQUE INDEX profile_view_revision ON profile_access_events(viewer_receipt,profile_revision);
CREATE UNIQUE INDEX profile_view_once ON profile_access_events(decision_id) WHERE use_kind='once';
CREATE INDEX profile_view_visit ON profile_access_events(org_id,mode,request_id,occurred_at);
CREATE TRIGGER profile_access_scope BEFORE INSERT ON profile_access_events
WHEN NOT EXISTS (
  SELECT 1 FROM profile_viewer_receipts v
  JOIN profile_requests q ON q.id=v.request_id AND q.pass_id=v.pass_id AND q.state='approved'
  JOIN pass_profile_policies policy ON policy.id=q.pass_policy_id
  WHERE v.id=NEW.viewer_receipt AND v.org_id=NEW.org_id AND v.mode=NEW.mode AND v.pass_id=NEW.pass_id
    AND v.request_id=NEW.request_id AND v.decision_id=NEW.decision_id AND v.outcome IS NULL
    AND v.request_revision=q.revision AND v.expires_at>NEW.occurred_at AND NEW.occurred_at>=v.viewed_at
    AND json_extract(policy.terms_json,'$.use')=CASE WHEN NEW.use_kind='once' THEN 'once' ELSE 'ongoing' END
    AND (NEW.use_kind<>'refresh' OR (
         json_extract(policy.terms_json,'$.updates')='follow_updates'
         AND NEW.profile_revision>(SELECT MAX(earlier.profile_revision) FROM profile_access_events earlier WHERE earlier.viewer_receipt=v.id)))
    AND ((NEW.use_kind='refresh') OR (NEW.id=NEW.viewer_receipt AND NEW.occurred_at=v.viewed_at))
)
BEGIN SELECT RAISE(ABORT,'profile view unavailable'); END;
CREATE TRIGGER profile_access_immutable BEFORE UPDATE ON profile_access_events
BEGIN SELECT RAISE(ABORT,'access event is immutable'); END;
