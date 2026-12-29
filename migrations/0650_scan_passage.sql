-- A Test controller owns one scanner generation and one encounter at a time.
CREATE TABLE passage_lanes (
  id TEXT NOT NULL PRIMARY KEY,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode='test'),
  scanner_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  scanner_generation INTEGER NOT NULL,
  session_generation INTEGER NOT NULL,
  config_generation INTEGER NOT NULL,
  generation INTEGER NOT NULL CHECK(generation>0),
  commissioned_at INTEGER NOT NULL,
  retired_at INTEGER,
  UNIQUE(org_id,mode,id,generation),
  UNIQUE(org_id,mode,scanner_id,generation)
);
CREATE UNIQUE INDEX passage_one_lane ON passage_lanes(org_id,mode,scanner_id)
  WHERE retired_at IS NULL;

CREATE TABLE passage_commands (
  id TEXT NOT NULL PRIMARY KEY,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode='test'),
  lane_id TEXT NOT NULL,
  generation INTEGER NOT NULL,
  scanner_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  encounter_id TEXT NOT NULL UNIQUE,
  operation_key TEXT NOT NULL,
  visit_id TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK(expires_at>created_at AND expires_at<=created_at+1000),
  state TEXT NOT NULL CHECK(state IN ('queued','sent','confirmed','expired','attended')),
  dispatched_at INTEGER,
  finished_at INTEGER,
  UNIQUE(org_id,mode,id),
  UNIQUE(org_id,mode,scanner_id,session_id,operation_key),
  FOREIGN KEY(org_id,mode,lane_id,generation) REFERENCES passage_lanes(org_id,mode,id,generation)
);
CREATE UNIQUE INDEX passage_one_pending ON passage_commands(org_id,mode,lane_id)
  WHERE state IN ('queued','sent');

-- The controller's durable journal is independent of the command delivery acknowledgment.
CREATE TABLE passage_receipts (
  id TEXT NOT NULL PRIMARY KEY,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode='test'),
  command_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('pulse','crossed','recovery')),
  recorded_at INTEGER NOT NULL,
  evidence_digest TEXT NOT NULL,
  staff_id TEXT,
  UNIQUE(org_id,mode,command_id,kind),
  FOREIGN KEY(org_id,mode,command_id) REFERENCES passage_commands(org_id,mode,id)
);

CREATE TRIGGER passage_command_on_win AFTER UPDATE OF state ON scans
WHEN NEW.mode='test' AND OLD.state='pending' AND NEW.state='done' AND NEW.outcome='ok'
  AND NEW.action_kind='check_in' AND NEW.direction IS NOT 'out' AND NEW.offline=0
BEGIN
  UPDATE passage_commands SET state='expired',finished_at=NEW.at
    WHERE org_id=NEW.org_id AND mode=NEW.mode AND scanner_id=NEW.scanner_id
      AND session_id=NEW.session_id AND state='queued' AND expires_at<=NEW.at;
  INSERT INTO passage_commands(id,org_id,mode,lane_id,generation,scanner_id,session_id,encounter_id,
    operation_key,visit_id,created_at,expires_at,state)
  SELECT NEW.id,NEW.org_id,NEW.mode,lane.id,lane.generation,lane.scanner_id,lane.session_id,
    proof.id,proof.operation_key,NEW.id,NEW.at,min(NEW.at+1000,proof.expires_at),'queued'
  FROM passage_lanes lane JOIN scan_presentations proof ON proof.org_id=lane.org_id AND proof.mode=lane.mode
    AND proof.scanner_id=lane.scanner_id AND proof.session_id=lane.session_id
    AND proof.operation_key=NEW.idempotency_key AND proof.action_id=NEW.action_id AND proof.actor_key=NEW.actor_key
    AND proof.pass_id=NEW.pass_id AND proof.state='used' AND proof.expires_at>NEW.at
  JOIN scanners device ON device.id=lane.scanner_id AND device.credential_epoch=lane.scanner_generation
    AND device.config_epoch=lane.config_generation AND device.device_role='scan'
  JOIN scanning_sessions session ON session.id=lane.session_id AND session.status='active'
    AND session.config_epoch=lane.session_generation
  WHERE lane.org_id=NEW.org_id AND lane.mode=NEW.mode AND lane.scanner_id=NEW.scanner_id
    AND lane.session_id=NEW.session_id AND lane.retired_at IS NULL
    AND EXISTS(SELECT 1 FROM scan_gates gate WHERE gate.last_scan_id=NEW.id AND gate.pass_id=NEW.pass_id
      AND gate.state IN ('in','used') AND gate.kind='check_in');
END;

CREATE TRIGGER passage_lane_insert BEFORE INSERT ON passage_lanes
WHEN NEW.retired_at IS NOT NULL OR NOT EXISTS(
  SELECT 1 FROM scanners device JOIN scanning_devices binding ON binding.scanner_id=device.id
  JOIN scanning_sessions session ON session.id=binding.session_id
  WHERE device.id=NEW.scanner_id AND device.org_id=NEW.org_id AND device.mode=NEW.mode
    AND device.credential_epoch=NEW.scanner_generation AND device.config_epoch=NEW.config_generation
    AND device.device_role='scan' AND session.id=NEW.session_id AND session.status='active'
    AND session.config_epoch=NEW.session_generation)
BEGIN SELECT RAISE(ABORT,'lane not authorized'); END;
CREATE TRIGGER passage_lane_immutable BEFORE UPDATE ON passage_lanes
BEGIN SELECT RAISE(ABORT,'lane generation immutable'); END;
CREATE TRIGGER passage_lane_no_delete BEFORE DELETE ON passage_lanes
WHEN NOT EXISTS (SELECT 1 FROM orgs o WHERE o.id = OLD.org_id AND o.status = 'deleted'
  AND o.purge_started_at IS NOT NULL AND o.purge_voided_at IS NOT NULL AND o.purged_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.org_id = o.id AND h.released_at IS NULL))
BEGIN SELECT RAISE(ABORT,'passage evidence required'); END;
CREATE TRIGGER passage_command_transition BEFORE UPDATE ON passage_commands
WHEN NEW.id<>OLD.id OR NEW.org_id<>OLD.org_id OR NEW.mode<>OLD.mode OR NEW.lane_id<>OLD.lane_id
  OR NEW.generation<>OLD.generation OR NEW.scanner_id<>OLD.scanner_id OR NEW.session_id<>OLD.session_id
  OR NEW.encounter_id<>OLD.encounter_id OR NEW.operation_key<>OLD.operation_key OR NEW.visit_id<>OLD.visit_id
  OR NEW.created_at<>OLD.created_at OR NEW.expires_at<>OLD.expires_at
  OR NOT ((OLD.state='queued' AND NEW.state='sent' AND NEW.dispatched_at>=NEW.created_at
      AND NEW.dispatched_at<NEW.expires_at AND NEW.finished_at IS NULL)
    OR (OLD.state='queued' AND NEW.state='expired' AND NEW.finished_at>=NEW.expires_at AND NEW.dispatched_at IS NULL)
    OR (OLD.state='sent' AND NEW.state IN ('confirmed','attended') AND NEW.dispatched_at=OLD.dispatched_at
      AND NEW.finished_at>=OLD.dispatched_at AND EXISTS(
      SELECT 1 FROM passage_receipts r WHERE r.command_id=NEW.id AND r.kind=
        CASE NEW.state WHEN 'confirmed' THEN 'crossed' ELSE 'recovery' END)))
BEGIN SELECT RAISE(ABORT,'invalid passage transition'); END;
CREATE TRIGGER passage_commands_no_delete BEFORE DELETE ON passage_commands
WHEN NOT EXISTS (SELECT 1 FROM orgs o WHERE o.id = OLD.org_id AND o.status = 'deleted'
  AND o.purge_started_at IS NOT NULL AND o.purge_voided_at IS NOT NULL AND o.purged_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.org_id = o.id AND h.released_at IS NULL))
BEGIN SELECT RAISE(ABORT,'passage evidence required'); END;
CREATE TRIGGER passage_receipts_immutable BEFORE UPDATE ON passage_receipts
BEGIN SELECT RAISE(ABORT,'passage evidence required'); END;
CREATE TRIGGER passage_receipts_no_delete BEFORE DELETE ON passage_receipts
WHEN NOT EXISTS (SELECT 1 FROM orgs o WHERE o.id = OLD.org_id AND o.status = 'deleted'
  AND o.purge_started_at IS NOT NULL AND o.purge_voided_at IS NOT NULL AND o.purged_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.org_id = o.id AND h.released_at IS NULL))
BEGIN SELECT RAISE(ABORT,'passage evidence required'); END;
