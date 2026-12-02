-- Saved Enterprise quotes (C13b-2, 10-plan.md §5a.4). A platform sales record: draft -> sent -> accepted | expired.
-- A prospect quote has no org until it is accepted. Figures are stored as estimated; accept recomputes them.
CREATE TABLE billing_quotes (
  id TEXT PRIMARY KEY,
  org_id TEXT REFERENCES orgs(id) ON DELETE CASCADE,
  prospect TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'accepted', 'expired')),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  input_json TEXT NOT NULL CHECK (json_valid(input_json)),
  figures_json TEXT NOT NULL CHECK (json_valid(figures_json)),
  quoted_minor INTEGER NOT NULL CHECK (quoted_minor >= 0),
  suggested_minor INTEGER NOT NULL CHECK (suggested_minor >= 0),
  catalog_version INTEGER NOT NULL,
  note TEXT CHECK (note IS NULL OR length(note) BETWEEN 1 AND 500),
  zone TEXT NOT NULL,
  expires_on TEXT NOT NULL CHECK (expires_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  created_by TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL,
  sent_at INTEGER,
  sent_by TEXT,
  accepted_at INTEGER,
  accepted_by TEXT,
  accepted_overlay_id TEXT REFERENCES catalog_overlays(id),
  expired_at INTEGER,
  expired_by TEXT,
  CHECK (org_id IS NOT NULL OR prospect IS NOT NULL),
  CHECK (status = 'accepted' OR (org_id IS NULL) <> (prospect IS NULL)),
  CHECK (json_type(figures_json, '$.flags.belowFloor') IS 'false' OR note IS NOT NULL),
  CHECK (json_type(figures_json, '$.flags.marginTooLow') IS 'false'),
  CHECK ((sent_at IS NULL) = (sent_by IS NULL)),
  CHECK (status <> 'sent' OR sent_at IS NOT NULL),
  CHECK ((status = 'accepted') = (accepted_at IS NOT NULL)),
  CHECK ((accepted_at IS NULL) = (accepted_by IS NULL)),
  CHECK ((accepted_at IS NULL) = (accepted_overlay_id IS NULL)),
  CHECK (status <> 'accepted' OR org_id IS NOT NULL),
  CHECK ((status = 'expired') = (expired_at IS NOT NULL)),
  CHECK ((expired_at IS NULL) = (expired_by IS NULL)),
  CHECK (expires_at > created_at)
);
CREATE INDEX billing_quotes_list ON billing_quotes (created_at DESC, id DESC);
CREATE INDEX billing_quotes_org ON billing_quotes (org_id, created_at DESC) WHERE org_id IS NOT NULL;
CREATE INDEX billing_quotes_open ON billing_quotes (expires_at) WHERE status IN ('draft', 'sent');
CREATE INDEX billing_quotes_overlay ON billing_quotes (accepted_overlay_id) WHERE accepted_overlay_id IS NOT NULL;

-- Only these moves: draft -> draft|sent|accepted|expired, sent -> accepted|expired. accepted and expired are final.
CREATE TRIGGER billing_quotes_final BEFORE UPDATE ON billing_quotes
WHEN OLD.status IN ('accepted', 'expired')
BEGIN SELECT RAISE(ABORT, 'a closed quote is final'); END;
CREATE TRIGGER billing_quotes_move BEFORE UPDATE OF status ON billing_quotes
WHEN OLD.status = 'sent' AND NEW.status NOT IN ('sent', 'accepted', 'expired')
BEGIN SELECT RAISE(ABORT, 'a sent quote cannot go back to draft'); END;
-- Once sent, the terms are fixed. Accept may only fill org_id (a prospect) and a missing note.
CREATE TRIGGER billing_quotes_fixed BEFORE UPDATE ON billing_quotes
WHEN OLD.status = 'sent' AND (
    NEW.input_json IS NOT OLD.input_json OR NEW.figures_json IS NOT OLD.figures_json
    OR NEW.quoted_minor IS NOT OLD.quoted_minor OR NEW.suggested_minor IS NOT OLD.suggested_minor
    OR NEW.catalog_version IS NOT OLD.catalog_version OR NEW.zone IS NOT OLD.zone
    OR NEW.expires_on IS NOT OLD.expires_on OR NEW.expires_at IS NOT OLD.expires_at
    OR NEW.prospect IS NOT OLD.prospect OR NEW.created_at IS NOT OLD.created_at OR NEW.created_by IS NOT OLD.created_by
    OR NEW.sent_at IS NOT OLD.sent_at OR NEW.sent_by IS NOT OLD.sent_by
    OR NEW.id IS NOT OLD.id OR NEW.revision < OLD.revision)
BEGIN SELECT RAISE(ABORT, 'a sent quote is fixed'); END;
-- A draft follows its customer (prospect -> org or back) while it stays a draft; a prospect quote gets its org on accept; nothing else moves.
CREATE TRIGGER billing_quotes_org_fixed BEFORE UPDATE OF org_id ON billing_quotes
WHEN NEW.org_id IS NOT OLD.org_id
  AND NOT (OLD.status = 'draft' AND NEW.status = 'draft')
  AND NOT (OLD.org_id IS NULL AND NEW.status = 'accepted')
BEGIN SELECT RAISE(ABORT, 'a quote keeps its org'); END;
CREATE TRIGGER billing_quotes_note_fixed BEFORE UPDATE OF note ON billing_quotes
WHEN OLD.status = 'sent' AND NEW.note IS NOT OLD.note AND NOT (OLD.note IS NULL AND NEW.status = 'accepted')
BEGIN SELECT RAISE(ABORT, 'a sent quote keeps its note'); END;
