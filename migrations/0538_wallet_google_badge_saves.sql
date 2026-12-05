-- BL15b: Google save and remove counts per instance of a pass linked as a staff badge (design bl15 §4). Adds only.
-- A second save holds the instance (held_at): the object goes INACTIVE and offers stop. Reads wallet_provider_instances (0037).
CREATE TABLE wallet_google_badge_saves (
  instance_id TEXT PRIMARY KEY REFERENCES wallet_provider_instances (id) ON DELETE CASCADE,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'test')),
  pass_id TEXT NOT NULL REFERENCES passes (id) ON DELETE CASCADE,
  saves INTEGER NOT NULL DEFAULT 0 CHECK (saves >= 0),
  dels INTEGER NOT NULL DEFAULT 0 CHECK (dels >= 0),
  held_at INTEGER,
  -- Hold steps still to run (rotate, audit, notice), comma-separated; set with held_at, emptied as each step lands.
  hold_pending TEXT
);
CREATE INDEX wallet_google_badge_saves_pass ON wallet_google_badge_saves (pass_id);
CREATE INDEX wallet_google_badge_saves_org ON wallet_google_badge_saves (org_id);

-- A developer org holds no Live row, whoever writes it (0156).
CREATE TRIGGER wallet_google_badge_saves_developer_no_live BEFORE INSERT ON wallet_google_badge_saves
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
