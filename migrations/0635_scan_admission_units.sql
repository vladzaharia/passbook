-- The occurrence is enrolled before its first admission. Capacity and its reset boundary are
-- immutable. All units, including a standalone ticket, share these two dimensions.
CREATE TABLE admission_scopes (
  id TEXT PRIMARY KEY NOT NULL REFERENCES scan_events(id) ON DELETE RESTRICT,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode='test'),
  generation INTEGER NOT NULL DEFAULT 1 CHECK(generation>0),
  opens_at INTEGER NOT NULL,
  closes_at INTEGER NOT NULL CHECK(closes_at>opens_at),
  places INTEGER NOT NULL CHECK(places>0),
  arrivals INTEGER NOT NULL CHECK(arrivals>0),
  UNIQUE(org_id,mode,id)
);
CREATE TABLE admission_capacity (
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  scope_id TEXT NOT NULL,
  dimension TEXT NOT NULL CHECK(dimension IN ('places','arrivals')),
  maximum INTEGER NOT NULL CHECK(maximum>0),
  committed INTEGER NOT NULL DEFAULT 0 CHECK(committed>=0),
  delegated INTEGER NOT NULL DEFAULT 0 CHECK(delegated>=0),
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
  CHECK(committed+delegated<=maximum),
  PRIMARY KEY(org_id,mode,scope_id,dimension),
  FOREIGN KEY(org_id,mode,scope_id) REFERENCES admission_scopes(org_id,mode,id)
);
CREATE TRIGGER admission_scope_open BEFORE INSERT ON admission_scopes
WHEN NOT EXISTS (
  SELECT 1 FROM scan_events e WHERE e.id=NEW.id AND e.org_id=NEW.org_id AND e.mode=NEW.mode
    AND e.opens_at=NEW.opens_at AND e.closes_at=NEW.closes_at AND e.archived_at IS NULL
    AND e.hard_limit=1 AND e.capacity=NEW.places
    AND NOT EXISTS (SELECT 1 FROM scans s WHERE s.event_id=e.id)
    AND NOT EXISTS (SELECT 1 FROM scan_presence p WHERE p.scope='event:'||e.id))
BEGIN SELECT RAISE(ABORT,'admission requires a fresh occurrence'); END;
CREATE TRIGGER admission_scope_dimensions AFTER INSERT ON admission_scopes
BEGIN
  INSERT INTO admission_capacity(org_id,mode,scope_id,dimension,maximum)
    VALUES(NEW.org_id,NEW.mode,NEW.id,'places',NEW.places),(NEW.org_id,NEW.mode,NEW.id,'arrivals',NEW.arrivals);
END;
CREATE TRIGGER admission_scope_freeze BEFORE UPDATE ON admission_scopes
BEGIN SELECT RAISE(ABORT,'admission scope is immutable'); END;
CREATE TRIGGER admission_event_freeze BEFORE UPDATE OF capacity,reentry,hard_limit,opens_at,closes_at,time_zone,mode,org_id ON scan_events
WHEN EXISTS(SELECT 1 FROM admission_scopes WHERE id=OLD.id)
  AND (NEW.capacity IS NOT OLD.capacity OR NEW.reentry<>OLD.reentry OR NEW.hard_limit<>OLD.hard_limit
    OR NEW.opens_at<>OLD.opens_at OR NEW.closes_at<>OLD.closes_at OR NEW.time_zone<>OLD.time_zone
    OR NEW.mode<>OLD.mode OR NEW.org_id<>OLD.org_id)
BEGIN SELECT RAISE(ABORT,'admission dimensions are immutable'); END;

CREATE TABLE event_seats (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  scope_id TEXT NOT NULL,
  section TEXT NOT NULL,
  row_label TEXT NOT NULL,
  seat_label TEXT NOT NULL,
  UNIQUE(org_id,mode,scope_id,id),
  UNIQUE(org_id,mode,scope_id,section,row_label,seat_label),
  FOREIGN KEY(org_id,mode,scope_id) REFERENCES admission_scopes(org_id,mode,id)
);
CREATE TABLE ticket_reservations (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  scope_id TEXT NOT NULL,
  seat_id TEXT,
  pass_id TEXT REFERENCES passes(id) ON DELETE SET NULL,
  order_ref TEXT NOT NULL,
  unit_no INTEGER NOT NULL CHECK(unit_no>0),
  expires_at INTEGER,
  state TEXT NOT NULL CHECK(state IN ('held','used','released')),
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
  UNIQUE(org_id,mode,scope_id,order_ref,unit_no),
  FOREIGN KEY(org_id,mode,scope_id) REFERENCES admission_scopes(org_id,mode,id),
  FOREIGN KEY(org_id,mode,scope_id,seat_id) REFERENCES event_seats(org_id,mode,scope_id,id)
);
CREATE UNIQUE INDEX admission_ticket_seat ON ticket_reservations(org_id,mode,scope_id,seat_id)
  WHERE seat_id IS NOT NULL AND state<>'released';
CREATE UNIQUE INDEX admission_ticket_pass ON ticket_reservations(org_id,mode,scope_id,pass_id)
  WHERE pass_id IS NOT NULL AND state<>'released';
CREATE TRIGGER admission_ticket_scope BEFORE INSERT ON ticket_reservations
WHEN NEW.state<>'held' OR NEW.revision<>1 OR NOT EXISTS (
  SELECT 1 FROM passes p WHERE p.id=NEW.pass_id AND p.org_id=NEW.org_id AND p.mode=NEW.mode
    AND p.deleted_at IS NULL AND p.removed_at IS NULL AND p.status='active'
    AND EXISTS (SELECT 1 FROM scan_event_templates t WHERE t.event_id=NEW.scope_id AND t.template_id=p.template_id))
BEGIN SELECT RAISE(ABORT,'invalid ticket assignment'); END;

CREATE TABLE admission_units (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  scope_id TEXT NOT NULL,
  source TEXT NOT NULL CHECK(source IN ('pass','included')),
  pass_id TEXT REFERENCES passes(id) ON DELETE SET NULL,
  sponsor_unit_id TEXT,
  created_at INTEGER NOT NULL,
  CHECK((source='pass' AND sponsor_unit_id IS NULL) OR (source='included' AND pass_id IS NULL AND sponsor_unit_id IS NOT NULL)),
  UNIQUE(org_id,mode,scope_id,id),
  UNIQUE(org_id,mode,scope_id,pass_id),
  FOREIGN KEY(org_id,mode,scope_id) REFERENCES admission_scopes(org_id,mode,id),
  FOREIGN KEY(org_id,mode,scope_id,sponsor_unit_id) REFERENCES admission_units(org_id,mode,scope_id,id)
);
CREATE TABLE admission_visits (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  scope_id TEXT NOT NULL,
  unit_id TEXT NOT NULL,
  visit_no INTEGER NOT NULL CHECK(visit_no>0),
  entry_id TEXT NOT NULL UNIQUE,
  exit_id TEXT UNIQUE,
  counted_from INTEGER NOT NULL,
  counted_until INTEGER,
  CHECK((exit_id IS NULL AND counted_until IS NULL) OR (exit_id IS NOT NULL AND counted_until>=counted_from)),
  UNIQUE(org_id,mode,scope_id,unit_id,visit_no),
  FOREIGN KEY(org_id,mode,scope_id,unit_id) REFERENCES admission_units(org_id,mode,scope_id,id)
);
CREATE UNIQUE INDEX admission_visit_open ON admission_visits(org_id,mode,scope_id,unit_id) WHERE exit_id IS NULL;
CREATE TRIGGER admission_visit_entry AFTER INSERT ON admission_visits
BEGIN
  SELECT CASE WHEN NEW.visit_no>1 AND NOT EXISTS (
    SELECT 1 FROM scan_events e WHERE e.id=NEW.scope_id AND e.org_id=NEW.org_id
      AND e.mode=NEW.mode AND e.reentry=1)
    THEN RAISE(ABORT,'event does not permit re-entry') END;
  UPDATE admission_capacity SET committed=committed+1,revision=revision+1
    WHERE org_id=NEW.org_id AND mode=NEW.mode AND scope_id=NEW.scope_id
      AND (dimension='places' OR (dimension='arrivals' AND NEW.visit_no=1));
  SELECT CASE WHEN changes()<>1+(NEW.visit_no=1) THEN RAISE(ABORT,'missing capacity dimension') END;
END;
CREATE TRIGGER admission_visit_exit BEFORE UPDATE ON admission_visits
WHEN OLD.exit_id IS NOT NULL OR NEW.exit_id IS NULL OR NEW.id<>OLD.id OR NEW.unit_id<>OLD.unit_id
  OR NEW.scope_id<>OLD.scope_id OR NEW.org_id<>OLD.org_id OR NEW.mode<>OLD.mode OR NEW.visit_no<>OLD.visit_no
  OR NEW.entry_id<>OLD.entry_id OR NEW.counted_from<>OLD.counted_from
BEGIN SELECT RAISE(ABORT,'visit evidence is immutable'); END;
CREATE TRIGGER admission_visit_leave AFTER UPDATE OF exit_id ON admission_visits
BEGIN
  UPDATE admission_capacity SET committed=committed-1,revision=revision+1
    WHERE org_id=NEW.org_id AND mode=NEW.mode AND scope_id=NEW.scope_id AND dimension='places';
  SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'missing occupancy dimension') END;
END;
CREATE TRIGGER admission_visit_immutable BEFORE DELETE ON admission_visits
WHEN NOT EXISTS (SELECT 1 FROM orgs o WHERE o.id = OLD.org_id AND o.status = 'deleted'
  AND o.purge_started_at IS NOT NULL AND o.purge_voided_at IS NOT NULL AND o.purged_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.org_id = o.id AND h.released_at IS NULL))
BEGIN SELECT RAISE(ABORT,'visit evidence cannot be removed'); END;

-- A solo winner creates exactly one pass unit. Visit numbers survive exit and re-entry.
CREATE TRIGGER admission_scan_entry AFTER UPDATE OF state ON scans
WHEN OLD.state='pending' AND NEW.state='done' AND NEW.outcome='ok' AND NEW.action_kind='check_in'
  AND NEW.direction IS NOT 'out' AND EXISTS(SELECT 1 FROM admission_scopes WHERE id=NEW.event_id)
BEGIN
  SELECT CASE WHEN NEW.offline<>0 OR NOT EXISTS (
    SELECT 1 FROM admission_scopes a JOIN passes p ON p.id=NEW.pass_id AND p.org_id=a.org_id AND p.mode=a.mode
    JOIN scan_gates g ON g.pass_id=p.id AND g.org_id=p.org_id AND g.mode=p.mode AND g.last_scan_id=NEW.id
    WHERE a.id=NEW.event_id AND a.org_id=NEW.org_id AND a.mode=NEW.mode
      AND NEW.at>=a.opens_at AND NEW.at<a.closes_at AND g.kind='check_in'
      AND p.status='active' AND p.removed_at IS NULL AND p.deleted_at IS NULL
      AND p.test_data_quarantined=0 AND NOT EXISTS (
        SELECT 1 FROM ticket_reservations t WHERE t.scope_id=a.id AND t.pass_id=p.id
          AND (t.state='released' OR (t.state='held' AND t.expires_at<=NEW.at))))
    THEN RAISE(ABORT,'admission witness unavailable') END;
  INSERT INTO admission_units(id,org_id,mode,scope_id,source,pass_id,created_at)
    VALUES(NEW.id,NEW.org_id,NEW.mode,NEW.event_id,'pass',NEW.pass_id,NEW.at)
    ON CONFLICT(org_id,mode,scope_id,pass_id) DO NOTHING;
  INSERT INTO admission_visits(id,org_id,mode,scope_id,unit_id,visit_no,entry_id,counted_from)
    SELECT NEW.id,u.org_id,u.mode,u.scope_id,u.id,
      1+(SELECT count(*) FROM admission_visits v WHERE v.unit_id=u.id),NEW.id,NEW.at
    FROM admission_units u WHERE u.org_id=NEW.org_id AND u.mode=NEW.mode AND u.scope_id=NEW.event_id
      AND u.pass_id=NEW.pass_id;
  SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'admission unit unavailable') END;
  UPDATE ticket_reservations SET state='used',revision=revision+1
    WHERE org_id=NEW.org_id AND mode=NEW.mode AND scope_id=NEW.event_id AND pass_id=NEW.pass_id AND state='held';
END;
CREATE TRIGGER admission_scan_exit AFTER UPDATE OF state ON scans
WHEN OLD.state='pending' AND NEW.state='done' AND NEW.outcome='ok' AND NEW.action_kind='check_in'
  AND NEW.direction='out' AND EXISTS(SELECT 1 FROM admission_scopes WHERE id=NEW.event_id)
BEGIN
  UPDATE admission_visits SET exit_id=NEW.id,counted_until=NEW.at
    WHERE org_id=NEW.org_id AND mode=NEW.mode AND scope_id=NEW.event_id AND exit_id IS NULL
      AND unit_id=(SELECT id FROM admission_units WHERE scope_id=NEW.event_id AND pass_id=NEW.pass_id);
  SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'no open admission visit') END;
END;
CREATE TRIGGER admission_desk_exit AFTER INSERT ON scans
WHEN NEW.state='done' AND NEW.outcome='ok' AND NEW.direction='out' AND NEW.out_cause='desk'
  AND EXISTS(SELECT 1 FROM admission_scopes WHERE id=NEW.event_id)
BEGIN
  UPDATE admission_visits SET exit_id=NEW.id,counted_until=NEW.at
    WHERE org_id=NEW.org_id AND mode=NEW.mode AND scope_id=NEW.event_id AND exit_id IS NULL
      AND unit_id=(SELECT id FROM admission_units WHERE scope_id=NEW.event_id AND pass_id=NEW.pass_id);
  SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'no open admission visit') END;
END;
CREATE TRIGGER admission_direct_scan BEFORE INSERT ON scans
WHEN NEW.state='done' AND NEW.outcome='ok' AND NOT (NEW.direction IS 'out' AND NEW.out_cause IS 'desk')
  AND EXISTS(SELECT 1 FROM admission_scopes WHERE id=NEW.event_id)
BEGIN SELECT RAISE(ABORT,'admission must use a pending claim'); END;
CREATE TRIGGER admission_undo BEFORE UPDATE OF undone_by ON scans
WHEN NEW.undone_by IS NOT NULL AND EXISTS(SELECT 1 FROM admission_scopes WHERE id=OLD.event_id)
BEGIN SELECT RAISE(ABORT,'admission needs a unit correction'); END;
CREATE TRIGGER admission_unit_retention BEFORE DELETE ON admission_units
WHEN NOT EXISTS (SELECT 1 FROM orgs o WHERE o.id = OLD.org_id AND o.status = 'deleted'
  AND o.purge_started_at IS NOT NULL AND o.purge_voided_at IS NOT NULL AND o.purged_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.org_id = o.id AND h.released_at IS NULL))
BEGIN SELECT RAISE(ABORT,'admission unit cannot be removed'); END;

-- A sponsor's original window survives a return. An included guest is a distinct unit whose
-- first entry consumes its own debit. Closing a visit never replenishes the period.
CREATE TABLE membership_admission_rules (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  scope_id TEXT NOT NULL,
  sponsor_pass_id TEXT REFERENCES passes(id) ON DELETE SET NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
  visit_guest_max INTEGER NOT NULL CHECK(visit_guest_max BETWEEN 0 AND 9),
  period_guest_max INTEGER NOT NULL CHECK(period_guest_max>=0),
  UNIQUE(org_id,mode,scope_id,id),
  UNIQUE(org_id,mode,scope_id,sponsor_pass_id),
  FOREIGN KEY(org_id,mode,scope_id) REFERENCES admission_scopes(org_id,mode,id)
);
CREATE TABLE membership_allowances (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  scope_id TEXT NOT NULL,
  rule_id TEXT NOT NULL,
  period_ref TEXT NOT NULL,
  from_ms INTEGER NOT NULL,
  until_ms INTEGER NOT NULL CHECK(until_ms>from_ms),
  issued INTEGER NOT NULL CHECK(issued>=0),
  used INTEGER NOT NULL DEFAULT 0 CHECK(used>=0),
  delegated INTEGER NOT NULL DEFAULT 0 CHECK(delegated>=0),
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
  CHECK(used+delegated<=issued),
  UNIQUE(org_id,mode,scope_id,id),
  UNIQUE(org_id,mode,scope_id,rule_id,period_ref),
  FOREIGN KEY(org_id,mode,scope_id,rule_id) REFERENCES membership_admission_rules(org_id,mode,scope_id,id)
);
CREATE TRIGGER membership_allowance_window BEFORE INSERT ON membership_allowances
WHEN NEW.used<>0 OR NEW.delegated<>0 OR NEW.revision<>1 OR NOT EXISTS (
  SELECT 1 FROM membership_admission_rules r WHERE r.id=NEW.rule_id AND NEW.issued<=r.period_guest_max)
  OR EXISTS (SELECT 1 FROM membership_allowances a WHERE a.rule_id=NEW.rule_id
    AND NEW.until_ms>a.from_ms AND NEW.from_ms<a.until_ms)
BEGIN SELECT RAISE(ABORT,'invalid allowance window'); END;
CREATE TABLE admission_unit_debits (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  scope_id TEXT NOT NULL,
  unit_id TEXT NOT NULL,
  allowance_id TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK(quantity=1),
  created_at INTEGER NOT NULL,
  UNIQUE(org_id,mode,scope_id,unit_id),
  FOREIGN KEY(org_id,mode,scope_id,unit_id) REFERENCES admission_units(org_id,mode,scope_id,id),
  FOREIGN KEY(org_id,mode,scope_id,allowance_id) REFERENCES membership_allowances(org_id,mode,scope_id,id)
);
CREATE TRIGGER admission_guest_debit BEFORE INSERT ON admission_unit_debits
WHEN NOT EXISTS (
  SELECT 1 FROM admission_units guest JOIN admission_units sponsor ON sponsor.id=guest.sponsor_unit_id
  JOIN membership_admission_rules rule ON rule.sponsor_pass_id=sponsor.pass_id AND rule.scope_id=sponsor.scope_id
  JOIN membership_allowances a ON a.rule_id=rule.id AND a.scope_id=rule.scope_id
  JOIN admission_visits visit ON visit.unit_id=sponsor.id AND visit.exit_id IS NULL
  WHERE guest.id=NEW.unit_id AND guest.scope_id=NEW.scope_id AND guest.source='included'
    AND a.id=NEW.allowance_id AND a.from_ms<=NEW.created_at AND a.until_ms>NEW.created_at
    AND (SELECT count(*) FROM admission_unit_debits d JOIN admission_units u ON u.id=d.unit_id
      WHERE u.sponsor_unit_id=sponsor.id)<rule.visit_guest_max)
BEGIN SELECT RAISE(ABORT,'guest allowance unavailable'); END;
CREATE TRIGGER admission_guest_spend AFTER INSERT ON admission_unit_debits
BEGIN
  UPDATE membership_allowances SET used=used+1, revision=revision+1
    WHERE org_id=NEW.org_id AND mode=NEW.mode AND scope_id=NEW.scope_id AND id=NEW.allowance_id;
  SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'guest allowance unavailable') END;
END;
CREATE TRIGGER admission_guest_visit BEFORE INSERT ON admission_visits
WHEN EXISTS(SELECT 1 FROM admission_units u WHERE u.id=NEW.unit_id AND u.source='included')
  AND NOT EXISTS(SELECT 1 FROM admission_unit_debits d WHERE d.unit_id=NEW.unit_id AND d.scope_id=NEW.scope_id)
BEGIN SELECT RAISE(ABORT,'included guest requires a debit'); END;
CREATE TRIGGER admission_debit_immutable BEFORE UPDATE ON admission_unit_debits
BEGIN SELECT RAISE(ABORT,'guest debit is immutable'); END;
CREATE TRIGGER admission_debit_no_delete BEFORE DELETE ON admission_unit_debits
WHEN NOT EXISTS (SELECT 1 FROM orgs o WHERE o.id = OLD.org_id AND o.status = 'deleted'
  AND o.purge_started_at IS NOT NULL AND o.purge_voided_at IS NOT NULL AND o.purged_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.org_id = o.id AND h.released_at IS NULL))
BEGIN SELECT RAISE(ABORT,'guest debit is immutable'); END;
CREATE TRIGGER admission_input_visit BEFORE INSERT ON admission_visits
WHEN NEW.exit_id IS NOT NULL OR NEW.visit_no<>1+(SELECT count(*) FROM admission_visits v WHERE v.unit_id=NEW.unit_id)
  OR NOT EXISTS (SELECT 1 FROM admission_scopes a WHERE a.id=NEW.scope_id
    AND NEW.counted_from>=a.opens_at AND NEW.counted_from<a.closes_at)
BEGIN SELECT RAISE(ABORT,'invalid admission visit'); END;
CREATE TRIGGER admission_ticket_transition BEFORE UPDATE ON ticket_reservations
WHEN NEW.org_id<>OLD.org_id OR NEW.mode<>OLD.mode OR NEW.scope_id<>OLD.scope_id OR NEW.id<>OLD.id
  OR NEW.seat_id IS NOT OLD.seat_id OR NEW.order_ref<>OLD.order_ref OR NEW.unit_no<>OLD.unit_no
  OR NEW.expires_at IS NOT OLD.expires_at OR (NEW.pass_id IS NOT OLD.pass_id AND NEW.pass_id IS NOT NULL)
  OR NOT ((NEW.pass_id IS NULL AND NEW.state=OLD.state AND NEW.revision=OLD.revision)
    OR (OLD.state='held' AND NEW.state IN ('used','released') AND NEW.revision=OLD.revision+1))
BEGIN SELECT RAISE(ABORT,'ticket assignment is immutable'); END;
CREATE TRIGGER admission_unit_identity BEFORE UPDATE ON admission_units
WHEN NEW.id<>OLD.id OR NEW.org_id<>OLD.org_id OR NEW.mode<>OLD.mode OR NEW.scope_id<>OLD.scope_id
  OR NEW.source<>OLD.source OR NEW.sponsor_unit_id IS NOT OLD.sponsor_unit_id OR NEW.created_at<>OLD.created_at
  OR NEW.pass_id IS NOT NULL
BEGIN SELECT RAISE(ABORT,'admission unit identity is immutable'); END;
