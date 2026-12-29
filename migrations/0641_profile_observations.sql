-- Link a successful visit to its authorized display. No former or current personal values.
CREATE TABLE profile_observations (
  scan_id TEXT PRIMARY KEY NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode='test'),
  pass_id TEXT NOT NULL REFERENCES passes(id) ON DELETE CASCADE,
  view_id TEXT NOT NULL UNIQUE REFERENCES profile_access_events(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL
);
CREATE INDEX profile_observations_pass ON profile_observations(org_id,mode,pass_id,created_at DESC);
CREATE TRIGGER profile_observation_guard BEFORE INSERT ON profile_observations
WHEN NOT EXISTS (
  SELECT 1 FROM profile_access_events e
  JOIN profile_viewer_receipts v ON v.id=e.viewer_receipt AND v.outcome='matched'
  JOIN profile_review_attempts a ON a.id=v.attempt_id AND a.state='used'
  JOIN scans s ON s.id=NEW.scan_id AND s.org_id=a.org_id AND s.mode=a.mode
    AND s.scanner_id=a.scanner_id AND s.idempotency_key=a.operation_key
  WHERE e.id=NEW.view_id AND e.org_id=NEW.org_id AND e.mode=NEW.mode AND e.pass_id=NEW.pass_id
    AND e.occurred_at<=NEW.created_at AND v.expires_at>NEW.created_at
    AND NOT EXISTS(SELECT 1 FROM profile_access_events x WHERE x.viewer_receipt=v.id AND x.profile_revision>e.profile_revision)
)
BEGIN SELECT RAISE(ABORT,'profile observation unavailable'); END;
CREATE TRIGGER profile_observation_immutable BEFORE UPDATE ON profile_observations
BEGIN SELECT RAISE(ABORT,'profile observation is immutable'); END;

-- A history read is separately auditable without changing the matching receipt.
CREATE TABLE profile_history_views (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode='test'),
  pass_id TEXT NOT NULL REFERENCES passes(id) ON DELETE CASCADE,
  view_id TEXT NOT NULL REFERENCES profile_access_events(id) ON DELETE CASCADE,
  prior_scan_id TEXT NOT NULL REFERENCES profile_observations(scan_id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL
);
CREATE INDEX profile_history_pass ON profile_history_views(org_id,mode,pass_id,created_at);
CREATE TRIGGER profile_history_scope BEFORE INSERT ON profile_history_views
WHEN NOT EXISTS (
  SELECT 1 FROM profile_access_events e JOIN profile_viewer_receipts v ON v.id=e.viewer_receipt
  JOIN profile_observations o ON o.scan_id=NEW.prior_scan_id AND o.org_id=e.org_id AND o.mode=e.mode AND o.pass_id=e.pass_id
  JOIN scans s ON s.id=o.scan_id AND s.state='done' AND s.outcome='ok' AND s.undone_by IS NULL
  JOIN profile_access_events p ON p.id=o.view_id AND p.decision_id=e.decision_id
  JOIN profile_viewer_receipts prior ON prior.id=p.viewer_receipt AND prior.history_zone_id=v.history_zone_id
    AND prior.recovery_epoch=v.recovery_epoch AND prior.user_access_revision=v.user_access_revision
    AND prior.check_revision=v.check_revision AND prior.outcome='matched'
  JOIN profile_review_locations site ON site.org_id=v.org_id AND site.mode=v.mode
    AND site.session_id=v.session_id AND site.zone_id=v.history_zone_id
  JOIN profile_requests q ON q.id=v.request_id
  JOIN pass_profile_policies pin ON pin.id=q.pass_policy_id
  WHERE e.id=NEW.view_id AND e.org_id=NEW.org_id AND e.mode=NEW.mode AND e.pass_id=NEW.pass_id
    AND v.outcome IS NULL AND v.expires_at>NEW.created_at AND p.profile_revision<e.profile_revision
    AND o.created_at>NEW.created_at-2592000000 AND s.action_kind='check_in'
    AND json_extract(pin.terms_json,'$.history') IN ('permitted_names','permitted_names_and_portraits')
    AND json_extract(pin.terms_json,'$.use')='ongoing'
    AND json_extract(pin.terms_json,'$.updates')='follow_updates'
)
BEGIN SELECT RAISE(ABORT,'profile history unavailable'); END;
CREATE TRIGGER profile_history_immutable BEFORE UPDATE ON profile_history_views
BEGIN SELECT RAISE(ABORT,'profile history is immutable'); END;
