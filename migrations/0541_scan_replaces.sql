-- A device that replaced another (kiosk lock recovery): redeeming its pairing code revokes the old one.
ALTER TABLE scanners ADD COLUMN replaces_id TEXT REFERENCES scanners(id) ON DELETE SET NULL;
-- The old device's credential_epoch when the code was minted: the redemption fails if it moved since.
ALTER TABLE scanners ADD COLUMN replaces_epoch INTEGER;
CREATE INDEX scanners_replaces ON scanners(replaces_id) WHERE replaces_id IS NOT NULL;

CREATE TRIGGER scanners_replaces_scope_insert BEFORE INSERT ON scanners
WHEN NEW.replaces_id IS NOT NULL
  AND (NEW.replaces_id = NEW.id OR NOT EXISTS (
    SELECT 1 FROM scanners o WHERE o.id = NEW.replaces_id AND o.org_id = NEW.org_id AND o.mode = NEW.mode))
BEGIN
  SELECT RAISE(ABORT, 'replaced scanner must be another scanner of the same org and mode');
END;

CREATE TRIGGER scanners_replaces_scope_update BEFORE UPDATE OF replaces_id ON scanners
WHEN NEW.replaces_id IS NOT NULL AND NEW.replaces_id IS NOT OLD.replaces_id
  AND (NEW.replaces_id = NEW.id OR NOT EXISTS (
    SELECT 1 FROM scanners o WHERE o.id = NEW.replaces_id AND o.org_id = NEW.org_id AND o.mode = NEW.mode))
BEGIN
  SELECT RAISE(ABORT, 'replaced scanner must be another scanner of the same org and mode');
END;
