-- An optional visit may show approved details without opening or completing a protected review.
ALTER TABLE profile_access_events ADD COLUMN optional_scan_id TEXT;
ALTER TABLE profile_access_events ADD COLUMN optional_actor_digest TEXT;
ALTER TABLE profile_access_events ADD COLUMN optional_expires_at INTEGER;
CREATE UNIQUE INDEX profile_optional_visit ON profile_access_events(optional_scan_id)
  WHERE optional_scan_id IS NOT NULL;
DROP TRIGGER profile_access_scope;
CREATE TRIGGER profile_access_scope BEFORE INSERT ON profile_access_events
WHEN NEW.optional_scan_id IS NULL AND NOT EXISTS (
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
CREATE TRIGGER profile_optional_scope BEFORE INSERT ON profile_access_events
WHEN NEW.optional_scan_id IS NOT NULL AND (
  NEW.viewer_receipt IS NOT NULL OR NEW.optional_actor_digest IS NULL OR NEW.optional_expires_at IS NULL
  OR NOT EXISTS (
    SELECT 1 FROM scans s
    JOIN profile_requests q ON q.pass_id=s.pass_id AND q.id=NEW.request_id AND q.state='approved'
    JOIN pass_profile_policies pin ON pin.id=q.pass_policy_id AND pin.required=0
    JOIN profile_decisions d ON d.id=NEW.decision_id AND d.request_id=q.id AND d.operation='accept'
      AND d.request_revision=q.revision
    WHERE s.id=NEW.optional_scan_id AND s.org_id=NEW.org_id AND s.mode=NEW.mode AND s.pass_id=NEW.pass_id
      AND s.state='done' AND s.outcome='ok' AND s.action_kind='check_in' AND s.direction IS NOT 'out'
      AND s.staff_id IS NOT NULL AND s.undone_by IS NULL AND s.actor_type='scanner'
      AND s.at>=d.created_at AND s.at<=NEW.occurred_at
      AND NEW.optional_expires_at>NEW.occurred_at AND NEW.optional_expires_at<=s.at+15000
      AND NEW.optional_expires_at<=d.created_at+1000*json_extract(pin.terms_json,'$.durationSeconds')
      AND json_extract(pin.terms_json,'$.channel')='staff_view'
      AND NEW.use_kind=json_extract(pin.terms_json,'$.use')
  )
)
BEGIN SELECT RAISE(ABORT,'optional profile view unavailable'); END;

DROP TRIGGER profile_first_use_pin;
CREATE TRIGGER profile_first_use_pin AFTER INSERT ON pass_profile_policies
WHEN NEW.required=0
BEGIN
  UPDATE passes SET profile_first_use=1 WHERE id=NEW.pass_id AND org_id=NEW.org_id AND mode=NEW.mode
    AND profile_first_use=0;
END;
DROP TRIGGER profile_first_use_fence;
CREATE TRIGGER profile_first_use_fence BEFORE UPDATE OF profile_first_use ON passes
WHEN NEW.profile_first_use<>OLD.profile_first_use AND (NEW.profile_first_use<>1 OR NOT EXISTS(
  SELECT 1 FROM pass_profile_policies t WHERE t.org_id=OLD.org_id AND t.mode=OLD.mode
    AND t.pass_id=OLD.id AND t.required=0))
BEGIN SELECT RAISE(ABORT,'first use marker is immutable'); END;

UPDATE passes SET profile_first_use=1 WHERE id IN (
  SELECT pass_id FROM pass_profile_policies WHERE required=0);

-- The Test viewer resolves one staff policy. Receipt approval is independent.
-- Reject unsupported combinations at publication, including imports and rollback.
CREATE TRIGGER profile_view_release_guard BEFORE INSERT ON template_releases
WHEN NEW.mode='test' AND EXISTS (
  SELECT 1 FROM template_versions v
  JOIN json_each(v.manifest,'$.scan.profileChecks') selection
  JOIN profile_sharing_policies policy ON policy.org_id=NEW.org_id AND policy.mode=NEW.mode
    AND policy.policy_id=json_extract(selection.value,'$.policyId')
    AND policy.version=json_extract(selection.value,'$.policyVersion')
  WHERE v.template_id=NEW.template_id AND v.version=NEW.version
  GROUP BY json_extract(policy.terms_json,'$.channel')
  HAVING count(*)>1 OR max(CASE
    WHEN json_extract(policy.terms_json,'$.purpose')='visit_receipt' THEN
      json_extract(policy.terms_json,'$.channel')!='email_delivery'
      OR json_extract(policy.terms_json,'$.assurance')!='endpoint'
      OR json_extract(policy.terms_json,'$.use')!='once'
      OR json_extract(policy.terms_json,'$.history')!='none'
      OR json_extract(selection.value,'$.required')!=0
    ELSE
      json_extract(policy.terms_json,'$.channel')!='staff_view'
      OR json_extract(policy.terms_json,'$.assurance')!='self'
      OR (json_extract(policy.terms_json,'$.audienceId') NOT IN ('staff','front-desk','manager')
        AND json_extract(policy.terms_json,'$.audienceId') NOT GLOB 'session/?*')
      OR (json_extract(selection.value,'$.required')=0 AND (
        json_extract(policy.terms_json,'$.history')!='none'
        OR json_type(policy.terms_json,'$.cardOnly') IS NOT NULL
        OR json_extract(policy.terms_json,'$.deskSkip.allowed')=1))
    END)=1
)
BEGIN SELECT RAISE(ABORT,'profile sharing policy unavailable'); END;
