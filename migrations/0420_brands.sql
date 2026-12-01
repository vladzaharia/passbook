-- MI-1: a brand is a named presentation inside one org. The org itself is the default brand and has no row.
CREATE TABLE brands (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  branding TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(branding)),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  revision INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  archived_at INTEGER
);
CREATE INDEX brands_org_status ON brands (org_id, status);

ALTER TABLE templates ADD COLUMN brand_id TEXT REFERENCES brands (id);
CREATE INDEX templates_brand ON templates (brand_id) WHERE brand_id IS NOT NULL;

CREATE TRIGGER templates_brand_org_insert
BEFORE INSERT ON templates
WHEN NEW.brand_id IS NOT NULL
  AND (NEW.org_id IS NULL OR NEW.org_id IS NOT (SELECT org_id FROM brands WHERE id = NEW.brand_id))
BEGIN
  SELECT RAISE(ABORT, 'BRAND_ORG_MISMATCH');
END;

CREATE TRIGGER templates_brand_org_update
BEFORE UPDATE OF brand_id, org_id ON templates
WHEN NEW.brand_id IS NOT NULL
  AND (NEW.org_id IS NULL OR NEW.org_id IS NOT (SELECT org_id FROM brands WHERE id = NEW.brand_id))
BEGIN
  SELECT RAISE(ABORT, 'BRAND_ORG_MISMATCH');
END;
