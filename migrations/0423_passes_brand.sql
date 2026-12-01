-- MI-1: a pass pins the brand of its issuing release at issue (NULL is the organization). It never changes.
ALTER TABLE passes ADD COLUMN brand_id TEXT REFERENCES brands (id);

CREATE TRIGGER passes_brand_org_insert
BEFORE INSERT ON passes
WHEN NEW.brand_id IS NOT NULL
  AND NEW.org_id IS NOT (SELECT org_id FROM brands WHERE id = NEW.brand_id)
BEGIN
  SELECT RAISE(ABORT, 'PASS_BRAND_ORG_MISMATCH');
END;

CREATE INDEX passes_org_brand ON passes (org_id, brand_id);

CREATE TRIGGER passes_brand_immutable
BEFORE UPDATE OF brand_id ON passes
WHEN NEW.brand_id IS NOT OLD.brand_id
BEGIN
  SELECT RAISE(ABORT, 'PASS_BRAND_IMMUTABLE');
END;

-- Move passes: optional scopes (brand, template) and a target brand. `to_brand_set = 0` keeps each pass's brand;
-- 1 gives every replacement `to_brand_id` (NULL is the organization).
ALTER TABLE identity_moves ADD COLUMN brand_id TEXT
  CHECK (brand_id IS NULL OR brand_id = 'org' OR length(brand_id) = 36); -- 'org' scopes to the organization's own passes
ALTER TABLE identity_moves ADD COLUMN template_id TEXT;
ALTER TABLE identity_moves ADD COLUMN to_brand_set INTEGER NOT NULL DEFAULT 0 CHECK (to_brand_set IN (0, 1));
ALTER TABLE identity_moves ADD COLUMN to_brand_id TEXT CHECK (to_brand_id IS NULL OR to_brand_set = 1);

CREATE INDEX passes_brand ON passes (brand_id) WHERE brand_id IS NOT NULL;
