-- Incident notes v2: a timeline of updates, a target audience, withdraw. The note's status, impact, updated_at and
-- resolved_at are copied from its latest update by a trigger; app code never writes them.
-- The table is tiny and prod has no users, so it is rebuilt in place (the component list gains 'scanning').
CREATE TABLE status_incidents_v2 (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  component TEXT CHECK (component IS NULL OR component IN
    ('api', 'apple_push', 'email', 'webhooks', 'google', 'samsung', 'scanning')),
  -- 'plans' is reserved and never written; every reader accepts 'all' and 'orgs' only.
  audience TEXT NOT NULL CHECK (audience IN ('all', 'orgs', 'plans')),
  status TEXT NOT NULL CHECK (status IN ('investigating', 'identified', 'monitoring', 'resolved')),
  impact TEXT NOT NULL CHECK (impact IN ('notice', 'degraded', 'outage')),
  updated_at INTEGER NOT NULL,
  resolved_at INTEGER,
  started_at INTEGER NOT NULL,
  withdrawn_at INTEGER,
  title_edited_at INTEGER,
  created_by TEXT,
  CHECK ((status = 'resolved') = (resolved_at IS NOT NULL))
);

INSERT INTO status_incidents_v2 (id, title, component, audience, status, impact, updated_at, resolved_at, started_at)
SELECT id, title, component, 'all', CASE WHEN resolved_at IS NULL THEN 'investigating' ELSE 'resolved' END,
  impact, coalesce(resolved_at, started_at), resolved_at, started_at
FROM status_incidents;

-- Each old note becomes its first update, and a resolved one gains a closing update (deterministic ids).
CREATE TABLE status_incident_seed AS
SELECT id || '-1' AS id, id AS incident_id, 'investigating' AS status, impact, note AS body, started_at AS posted_at
FROM status_incidents
UNION ALL
SELECT id || '-2', id, 'resolved', impact, 'Resolved.', resolved_at FROM status_incidents WHERE resolved_at IS NOT NULL;

DROP TABLE status_incidents;
ALTER TABLE status_incidents_v2 RENAME TO status_incidents;
CREATE INDEX status_incidents_live ON status_incidents (resolved_at, started_at DESC) WHERE withdrawn_at IS NULL;

CREATE TABLE status_incident_updates (
  id TEXT PRIMARY KEY,
  incident_id TEXT NOT NULL REFERENCES status_incidents (id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('investigating', 'identified', 'monitoring', 'resolved')),
  impact TEXT NOT NULL CHECK (impact IN ('notice', 'degraded', 'outage')),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 600),
  posted_at INTEGER NOT NULL,
  posted_by TEXT,
  edited_at INTEGER
);
CREATE INDEX status_incident_updates_note ON status_incident_updates (incident_id, posted_at DESC, id DESC);
INSERT INTO status_incident_updates (id, incident_id, status, impact, body, posted_at)
SELECT id, incident_id, status, impact, body, posted_at FROM status_incident_seed;
DROP TABLE status_incident_seed;

CREATE TABLE status_incident_orgs (
  incident_id TEXT NOT NULL REFERENCES status_incidents (id) ON DELETE CASCADE,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  added_at INTEGER NOT NULL,
  PRIMARY KEY (incident_id, org_id)
);
CREATE INDEX status_incident_orgs_org ON status_incident_orgs (org_id, incident_id);

CREATE TABLE status_notice_dismissals (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  incident_id TEXT NOT NULL REFERENCES status_incidents (id) ON DELETE CASCADE,
  update_id TEXT NOT NULL,
  dismissed_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, incident_id)
);
CREATE INDEX status_notice_dismissals_incident ON status_notice_dismissals (incident_id);

-- Backstop: a closed note takes no update. The service inserts conditionally, so its normal path never aborts.
CREATE TRIGGER status_incident_updates_guard BEFORE INSERT ON status_incident_updates
WHEN EXISTS (SELECT 1 FROM status_incidents WHERE id = NEW.incident_id AND (resolved_at IS NOT NULL OR withdrawn_at IS NOT NULL))
BEGIN SELECT RAISE(ABORT, 'incident closed'); END;

-- The only writer of the note's current state: the newest update wins.
CREATE TRIGGER status_incident_updates_apply AFTER INSERT ON status_incident_updates
BEGIN
  UPDATE status_incidents SET status = NEW.status, impact = NEW.impact, updated_at = NEW.posted_at,
    resolved_at = CASE WHEN NEW.status = 'resolved' THEN NEW.posted_at END
  WHERE id = NEW.incident_id AND NEW.posted_at > updated_at;
END;
