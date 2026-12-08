-- Org screen art: verdict marks and posters an org uploads once and its screens reference by sha.
CREATE TABLE org_screen_art (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  -- sha-256 of the stored bytes; input_sha is the uploaded bytes' (a re-upload of either finds the row).
  sha TEXT NOT NULL CHECK (length(sha) = 64 AND sha NOT GLOB '*[^0-9a-f]*'),
  input_sha TEXT NOT NULL CHECK (length(input_sha) = 64 AND input_sha NOT GLOB '*[^0-9a-f]*'),
  r2_key TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('mark', 'poster')),
  content_type TEXT NOT NULL CHECK (content_type IN ('image/png', 'image/webp')),
  width INTEGER NOT NULL CHECK (width BETWEEN 1 AND 2560),
  height INTEGER NOT NULL CHECK (height BETWEEN 1 AND 2560),
  bytes INTEGER NOT NULL CHECK (bytes BETWEEN 1 AND 1572864),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
  focus_x INTEGER NOT NULL DEFAULT 50 CHECK (focus_x BETWEEN 0 AND 100),
  focus_y INTEGER NOT NULL DEFAULT 50 CHECK (focus_y BETWEEN 0 AND 100),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'quarantined')),
  quarantined_at INTEGER,
  quarantine_reason TEXT,
  created_by_type TEXT NOT NULL CHECK (created_by_type IN ('user', 'api_key')),
  created_by TEXT NOT NULL,
  created_by_key_name TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (kind <> 'mark' OR content_type = 'image/png'),
  CHECK (kind <> 'poster' OR content_type = 'image/webp')
);
CREATE UNIQUE INDEX org_screen_art_sha ON org_screen_art (org_id, kind, sha);
CREATE INDEX org_screen_art_kind_status ON org_screen_art (org_id, kind, status);
CREATE INDEX org_screen_art_input_sha ON org_screen_art (org_id, input_sha);

-- Marks an org whose bucket prefix may hold an object no row names (written before every put or delete).
CREATE TABLE screen_art_reconcile (
  org_id TEXT PRIMARY KEY,
  marked_at INTEGER NOT NULL
) WITHOUT ROWID;

-- Kept record of a removed item, platform only; no foreign key so it outlives the org.
CREATE TABLE screen_art_evidence (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('mark', 'poster')),
  sha TEXT NOT NULL,
  r2_key TEXT NOT NULL,
  reason TEXT NOT NULL,
  actor_id TEXT,
  at INTEGER NOT NULL,
  released_at INTEGER
);
CREATE INDEX screen_art_evidence_org ON screen_art_evidence (org_id, at);
