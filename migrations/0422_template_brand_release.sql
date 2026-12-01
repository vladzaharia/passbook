-- MI-1: the brand is part of a release. A candidate snapshots the template's brand; a release carries it.
ALTER TABLE template_candidates ADD COLUMN brand_id TEXT REFERENCES brands (id);
ALTER TABLE template_releases ADD COLUMN brand_id TEXT REFERENCES brands (id);

CREATE TRIGGER template_candidates_brand_org_insert
BEFORE INSERT ON template_candidates
WHEN NEW.brand_id IS NOT NULL
  AND NEW.org_id IS NOT (SELECT org_id FROM brands WHERE id = NEW.brand_id)
BEGIN
  SELECT RAISE(ABORT, 'BRAND_ORG_MISMATCH');
END;

-- A release names the brand its provenance expects: the approved candidate's; for a system or legacy
-- release the previous release's, else the template's latest Live release's, else the template's own.
CREATE TRIGGER template_releases_brand_insert
BEFORE INSERT ON template_releases
WHEN (NEW.brand_id IS NOT NULL
    AND NEW.org_id IS NOT (SELECT org_id FROM brands WHERE id = NEW.brand_id))
  OR NEW.brand_id IS NOT (
    CASE
      WHEN NEW.candidate_id IS NOT NULL
        THEN (SELECT brand_id FROM template_candidates WHERE id = NEW.candidate_id)
      WHEN NEW.previous_release_id IS NOT NULL
        THEN (SELECT brand_id FROM template_releases WHERE id = NEW.previous_release_id)
      WHEN EXISTS (SELECT 1 FROM template_releases
          WHERE template_id = NEW.template_id AND mode = 'live' AND provider = 'apple')
        THEN (SELECT brand_id FROM template_releases
          WHERE template_id = NEW.template_id AND mode = 'live' AND provider = 'apple'
          ORDER BY created_at DESC, generation DESC, id DESC LIMIT 1)
      ELSE (SELECT brand_id FROM templates WHERE id = NEW.template_id)
    END)
BEGIN
  SELECT RAISE(ABORT, 'RELEASE_BRAND_MISMATCH');
END;

CREATE INDEX template_candidates_brand ON template_candidates (brand_id) WHERE brand_id IS NOT NULL;
CREATE INDEX template_releases_brand ON template_releases (brand_id) WHERE brand_id IS NOT NULL;
