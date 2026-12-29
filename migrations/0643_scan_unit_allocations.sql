-- One Test-only ticket allocation fences both the unit and its two capacity dimensions. Expiry
-- ends local use. It does not restore cloud authority or discharge any unsettled exposure.
CREATE TABLE admission_allocations (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode='test'),
  scope_id TEXT NOT NULL,
  pass_id TEXT NOT NULL,
  ticket_id TEXT NOT NULL,
  ticket_revision INTEGER NOT NULL,
  owner_generation INTEGER NOT NULL,
  credential_generation INTEGER NOT NULL,
  lifecycle_generation INTEGER NOT NULL,
  scanner_id TEXT NOT NULL,
  scanner_generation INTEGER NOT NULL,
  session_id TEXT NOT NULL,
  session_generation INTEGER NOT NULL,
  event_generation INTEGER NOT NULL,
  config_generation INTEGER NOT NULL,
  generation INTEGER NOT NULL CHECK(generation>0),
  key_id TEXT NOT NULL,
  reader_key TEXT NOT NULL,
  issued_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK(expires_at>issued_at AND expires_at<=issued_at+900000),
  operation_key TEXT NOT NULL,
  manifest TEXT NOT NULL CHECK(json_valid(manifest)),
  signature TEXT NOT NULL CHECK(length(signature)=128),
  state TEXT NOT NULL CHECK(state IN ('active','closed')),
  close_digest TEXT,
  closed_at INTEGER,
  spent INTEGER CHECK(spent IN (0,1)),
  CHECK((state='active' AND close_digest IS NULL AND closed_at IS NULL AND spent IS NULL)
    OR (state='closed' AND close_digest IS NOT NULL AND closed_at IS NOT NULL AND spent IS NOT NULL)),
  UNIQUE(org_id,mode,scope_id,id),
  UNIQUE(org_id,mode,scope_id,ticket_id,generation),
  UNIQUE(org_id,mode,scanner_id,session_id,operation_key),
  FOREIGN KEY(org_id,mode,scope_id) REFERENCES admission_scopes(org_id,mode,id)
);
CREATE UNIQUE INDEX admission_allocation_single_unit ON admission_allocations(org_id,mode,scope_id,ticket_id)
  WHERE state='active';
CREATE UNIQUE INDEX admission_allocation_single_pass ON admission_allocations(org_id,mode,pass_id)
  WHERE state='active';
CREATE UNIQUE INDEX admission_allocation_single_reader ON admission_allocations(org_id,mode,scanner_id)
  WHERE state='active';
CREATE TABLE admission_allocation_receipts (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  scope_id TEXT NOT NULL,
  allocation_id TEXT NOT NULL,
  generation INTEGER NOT NULL,
  sequence INTEGER NOT NULL CHECK(sequence=1),
  operation_key TEXT NOT NULL,
  proof_digest TEXT NOT NULL,
  observed_at INTEGER NOT NULL,
  UNIQUE(org_id,mode,scope_id,allocation_id,sequence),
  UNIQUE(org_id,mode,operation_key),
  FOREIGN KEY(org_id,mode,scope_id,allocation_id) REFERENCES admission_allocations(org_id,mode,scope_id,id)
);

CREATE TRIGGER admission_allocation_reserve AFTER INSERT ON admission_allocations
BEGIN
  SELECT CASE WHEN NEW.state<>'active' OR NOT EXISTS (
    SELECT 1 FROM ticket_reservations t JOIN passes p ON p.id=t.pass_id
    JOIN admission_scopes scope ON scope.id=t.scope_id
    JOIN scan_events e ON e.id=scope.id AND e.config_epoch=NEW.event_generation AND e.archived_at IS NULL
    JOIN scanning_sessions ss ON ss.id=NEW.session_id AND ss.status='active' AND ss.config_epoch=NEW.session_generation
    JOIN scanners scanner ON scanner.id=NEW.scanner_id AND scanner.device_role='scan'
      AND scanner.credential_epoch=NEW.scanner_generation AND scanner.config_epoch=NEW.config_generation
    JOIN scanning_devices device ON device.scanner_id=scanner.id AND device.session_id=ss.id
    WHERE t.id=NEW.ticket_id AND t.scope_id=NEW.scope_id AND t.org_id=NEW.org_id AND t.mode=NEW.mode
      AND t.state='held' AND t.revision=NEW.ticket_revision AND p.id=NEW.pass_id
      AND p.status='active' AND p.deleted_at IS NULL AND p.removed_at IS NULL AND p.test_data_quarantined=0
      AND p.profile_required=0 AND p.owner_generation=NEW.owner_generation
      AND p.credential_generation=NEW.credential_generation AND p.lifecycle_generation=NEW.lifecycle_generation
      AND NEW.issued_at>=scope.opens_at AND NEW.expires_at<=scope.closes_at
      AND (t.expires_at IS NULL OR t.expires_at>=NEW.expires_at)
      AND NOT EXISTS(SELECT 1 FROM admission_units u WHERE u.scope_id=scope.id AND u.pass_id=p.id)
      AND NOT EXISTS(SELECT 1 FROM pass_profile_policies pin WHERE pin.pass_id=p.id)
      AND NOT EXISTS(SELECT 1 FROM pass_credential_transfers tr WHERE tr.pass_id=p.id AND tr.state='pending')
      AND NOT EXISTS(SELECT 1 FROM pass_rolling roll WHERE roll.pass_id=p.id)
      AND NOT EXISTS(SELECT 1 FROM credential_bindings bind WHERE bind.pass_id=p.id AND bind.state='active')
      AND NOT EXISTS(SELECT 1 FROM scan_offline_state lease WHERE lease.org_id=p.org_id
        AND lease.roster_at>0 AND lease.roster_at+86400000>NEW.issued_at)
      AND NEW.generation=1+COALESCE((SELECT max(a.generation) FROM admission_allocations a
        WHERE a.ticket_id=NEW.ticket_id AND a.id<>NEW.id),0))
    THEN RAISE(ABORT,'exclusive ticket unavailable') END;
  UPDATE admission_capacity SET delegated=delegated+1,revision=revision+1
    WHERE org_id=NEW.org_id AND mode=NEW.mode AND scope_id=NEW.scope_id;
  SELECT CASE WHEN changes()<>2 THEN RAISE(ABORT,'allocation capacity unavailable') END;
END;

CREATE TRIGGER admission_allocation_cloud_fence BEFORE UPDATE OF state ON scans
WHEN NEW.state='done' AND NEW.outcome='ok' AND EXISTS(
  SELECT 1 FROM admission_allocations a WHERE a.org_id=NEW.org_id AND a.mode=NEW.mode
    AND a.pass_id=NEW.pass_id AND a.state='active')
BEGIN SELECT RAISE(ABORT,'ticket is delegated'); END;
CREATE TRIGGER admission_allocation_unit_fence BEFORE INSERT ON admission_units
WHEN NEW.pass_id IS NOT NULL AND EXISTS(
  SELECT 1 FROM admission_allocations a WHERE a.org_id=NEW.org_id AND a.mode=NEW.mode
    AND a.pass_id=NEW.pass_id AND a.state='active')
BEGIN SELECT RAISE(ABORT,'ticket is delegated'); END;

CREATE TRIGGER admission_allocation_close BEFORE UPDATE ON admission_allocations
WHEN OLD.state<>'active' OR NEW.state<>'closed' OR NEW.id<>OLD.id OR NEW.mode<>OLD.mode
  OR NEW.org_id<>OLD.org_id OR NEW.pass_id<>OLD.pass_id OR NEW.ticket_id<>OLD.ticket_id
  OR NEW.scope_id<>OLD.scope_id OR NEW.generation<>OLD.generation OR NEW.reader_key<>OLD.reader_key
  OR NEW.signature<>OLD.signature OR NEW.manifest<>OLD.manifest OR NEW.issued_at<>OLD.issued_at
  OR NEW.expires_at<>OLD.expires_at OR NEW.session_id<>OLD.session_id OR NEW.scanner_id<>OLD.scanner_id
  OR NEW.operation_key<>OLD.operation_key OR NEW.ticket_revision<>OLD.ticket_revision OR NEW.key_id<>OLD.key_id
  OR NEW.owner_generation<>OLD.owner_generation OR NEW.credential_generation<>OLD.credential_generation
  OR NEW.lifecycle_generation<>OLD.lifecycle_generation OR NEW.scanner_generation<>OLD.scanner_generation
  OR NEW.session_generation<>OLD.session_generation OR NEW.event_generation<>OLD.event_generation
  OR NEW.config_generation<>OLD.config_generation
  OR NEW.spent<>(SELECT count(*) FROM admission_allocation_receipts r WHERE r.allocation_id=NEW.id AND r.generation=NEW.generation)
BEGIN SELECT RAISE(ABORT,'allocation requires complete close'); END;

CREATE TRIGGER admission_allocation_complete AFTER UPDATE OF state ON admission_allocations
BEGIN
  UPDATE admission_capacity SET delegated=delegated-1,revision=revision+1
    WHERE org_id=NEW.org_id AND mode=NEW.mode AND scope_id=NEW.scope_id;
  SELECT CASE WHEN changes()<>2 THEN RAISE(ABORT,'allocation capacity unavailable') END;
  INSERT INTO admission_units(id,org_id,mode,scope_id,source,pass_id,created_at)
    SELECT receipt.id,NEW.org_id,NEW.mode,NEW.scope_id,'pass',NEW.pass_id,receipt.observed_at
    FROM admission_allocation_receipts receipt WHERE receipt.allocation_id=NEW.id AND NEW.spent=1;
  INSERT INTO admission_visits(id,org_id,mode,scope_id,unit_id,visit_no,entry_id,counted_from)
    SELECT receipt.id,NEW.org_id,NEW.mode,NEW.scope_id,receipt.id,1,receipt.id,receipt.observed_at
    FROM admission_allocation_receipts receipt WHERE receipt.allocation_id=NEW.id AND NEW.spent=1;
  UPDATE ticket_reservations SET state='used',revision=revision+1
    WHERE id=NEW.ticket_id AND state='held' AND revision=NEW.ticket_revision AND NEW.spent=1;
  SELECT CASE WHEN changes()<>NEW.spent THEN RAISE(ABORT,'ticket changed during allocation') END;
END;
CREATE TRIGGER admission_allocation_no_delete BEFORE DELETE ON admission_allocations
WHEN NOT EXISTS (SELECT 1 FROM orgs o WHERE o.id = OLD.org_id AND o.status = 'deleted'
  AND o.purge_started_at IS NOT NULL AND o.purge_voided_at IS NOT NULL AND o.purged_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.org_id = o.id AND h.released_at IS NULL))
BEGIN SELECT RAISE(ABORT,'allocation must retain evidence'); END;
CREATE TRIGGER admission_allocation_receipt_no_delete BEFORE DELETE ON admission_allocation_receipts
WHEN NOT EXISTS (SELECT 1 FROM orgs o WHERE o.id = OLD.org_id AND o.status = 'deleted'
  AND o.purge_started_at IS NOT NULL AND o.purge_voided_at IS NOT NULL AND o.purged_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM retention_holds h WHERE h.org_id = o.id AND h.released_at IS NULL))
BEGIN SELECT RAISE(ABORT,'allocation must retain evidence'); END;
CREATE TRIGGER admission_allocation_receipt_immutable BEFORE UPDATE ON admission_allocation_receipts
BEGIN SELECT RAISE(ABORT,'allocation receipt is immutable'); END;
