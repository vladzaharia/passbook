-- Lobby pause history: one row per pause window of a kiosk, so a read taken while it was paused is told apart
-- after the resume (`scanners.paused_at` holds only the current pause). The scanners triggers below write it, so
-- every pause path (admin, manager, the kiosk's own menu) is covered; no service writes it.
-- The close trigger reads updated_at as resumed_at: every resume writer must bump updated_at, or the window has zero length.
CREATE TABLE scan_kiosk_pauses (
  scanner_id TEXT NOT NULL REFERENCES scanners (id) ON DELETE CASCADE,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'test')),
  paused_at INTEGER NOT NULL,
  resumed_at INTEGER,
  PRIMARY KEY (scanner_id, paused_at),
  CHECK (resumed_at IS NULL OR resumed_at >= paused_at)
);
CREATE INDEX scan_kiosk_pauses_org ON scan_kiosk_pauses (org_id);

-- A pause already open at migration time.
INSERT INTO scan_kiosk_pauses (scanner_id, org_id, mode, paused_at)
SELECT id, org_id, mode, paused_at FROM scanners WHERE paused_at IS NOT NULL;

CREATE TRIGGER scan_kiosk_pauses_developer_no_live BEFORE INSERT ON scan_kiosk_pauses
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

CREATE TRIGGER scan_kiosk_pauses_open AFTER UPDATE OF paused_at ON scanners
WHEN OLD.paused_at IS NULL AND NEW.paused_at IS NOT NULL
BEGIN
  INSERT OR IGNORE INTO scan_kiosk_pauses (scanner_id, org_id, mode, paused_at)
  VALUES (NEW.id, NEW.org_id, NEW.mode, NEW.paused_at);
END;
CREATE TRIGGER scan_kiosk_pauses_close AFTER UPDATE OF paused_at ON scanners
WHEN OLD.paused_at IS NOT NULL AND NEW.paused_at IS NULL
BEGIN
  UPDATE scan_kiosk_pauses SET resumed_at = max(OLD.paused_at, NEW.updated_at)
   WHERE scanner_id = NEW.id AND paused_at = OLD.paused_at AND resumed_at IS NULL;
END;
