-- The codes an event's doors accept (`accepted-codes.ts`): a JSON array of kinds, NULL inherits.
ALTER TABLE scan_events ADD COLUMN accepted_codes TEXT CHECK (accepted_codes IS NULL OR json_valid(accepted_codes));

-- The set is part of the event's configuration: an override that read the old set no longer commits.
DROP TRIGGER IF EXISTS scan_events_config_epoch;
CREATE TRIGGER scan_events_config_epoch AFTER UPDATE OF match_input, match_values, opens_at, closes_at, time_zone, capacity, reentry, hard_limit, accepted_codes, archived_at, org_id, mode ON scan_events
WHEN NEW.config_epoch = OLD.config_epoch AND (NEW.match_input IS NOT OLD.match_input OR NEW.match_values IS NOT OLD.match_values OR NEW.opens_at IS NOT OLD.opens_at OR NEW.closes_at IS NOT OLD.closes_at OR NEW.time_zone IS NOT OLD.time_zone OR NEW.capacity IS NOT OLD.capacity OR NEW.reentry IS NOT OLD.reentry OR NEW.hard_limit IS NOT OLD.hard_limit OR NEW.accepted_codes IS NOT OLD.accepted_codes OR NEW.archived_at IS NOT OLD.archived_at OR NEW.org_id IS NOT OLD.org_id OR NEW.mode IS NOT OLD.mode)
BEGIN UPDATE scan_events SET config_epoch = config_epoch + 1 WHERE rowid = NEW.rowid; END;

-- When a door-side set last changed (not any other edit): a queued read is judged against the current set, and a
-- change after the read is recorded with its replay.
ALTER TABLE scan_events ADD COLUMN accepted_codes_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE scanners ADD COLUMN accepted_codes_at INTEGER NOT NULL DEFAULT 0;
CREATE TRIGGER scan_events_accepted_codes_at AFTER UPDATE OF accepted_codes ON scan_events
WHEN NEW.accepted_codes IS NOT OLD.accepted_codes
BEGIN UPDATE scan_events SET accepted_codes_at = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) WHERE rowid = NEW.rowid; END;
CREATE TRIGGER scanners_accepted_codes_at AFTER UPDATE OF settings ON scanners
WHEN json_extract(NEW.settings, '$.checkIn.acceptedCodes') IS NOT json_extract(OLD.settings, '$.checkIn.acceptedCodes')
BEGIN UPDATE scanners SET accepted_codes_at = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) WHERE rowid = NEW.rowid; END;

-- `scan.levels.access` is retired: nothing enforced it.
DELETE FROM settings WHERE key = 'scan.levels.access';
