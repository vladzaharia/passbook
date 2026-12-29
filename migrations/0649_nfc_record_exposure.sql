-- A reservation charges the entire window, including uncertain, abandoned and revoked signatures.
CREATE TABLE tag_record_exposures (
  issue_id TEXT NOT NULL REFERENCES tag_record_issues(id),
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode='test'),
  trust_id TEXT NOT NULL REFERENCES tag_record_trust(id),
  catalog INTEGER NOT NULL CHECK(catalog BETWEEN 0 AND 255),
  product INTEGER NOT NULL CHECK(product BETWEEN 0 AND 65535),
  cap INTEGER NOT NULL CHECK(cap BETWEEN 1 AND 4096),
  PRIMARY KEY(issue_id,catalog,product)
);
CREATE INDEX tag_record_exposure_product ON tag_record_exposures(org_id,mode,trust_id,catalog,product);
CREATE TRIGGER tag_record_exposure_scope BEFORE INSERT ON tag_record_exposures
BEGIN
  SELECT RAISE(ABORT,'record exposure scope') WHERE NOT EXISTS (
    SELECT 1 FROM tag_record_issues i
      JOIN tag_record_catalogs c ON c.id=i.catalog_id AND c.trust_id=NEW.trust_id
      JOIN tag_record_trust t ON t.id=c.trust_id AND t.profile='basic' AND t.compromised_at IS NULL
      JOIN json_each(c.snapshot,'$.catalogs') entry
      JOIN json_each(entry.value,'$.catalog.products') term
    WHERE i.id=NEW.issue_id AND i.org_id=NEW.org_id AND i.mode=NEW.mode AND i.state='reserved'
      AND json_extract(entry.value,'$.catalog.version')=NEW.catalog
      AND json_extract(term.value,'$.product')=NEW.product
      AND json_extract(term.value,'$.exposureCap')=NEW.cap
      AND json_extract(term.value,'$.rosterRequired')=0
      AND json_extract(term.value,'$.risk')='repeatable'
      AND json_extract(term.value,'$.minimumProof')='record'
  );
  SELECT RAISE(ABORT,'record exposure exceeded') WHERE NEW.cap <= (
    SELECT count(*) FROM tag_record_exposures x JOIN tag_record_issues i ON i.id=x.issue_id
    WHERE x.org_id=NEW.org_id AND x.mode=NEW.mode AND x.trust_id=NEW.trust_id
      AND x.catalog=NEW.catalog AND x.product=NEW.product
      AND i.expires_at>(SELECT issued_at FROM tag_record_issues WHERE id=NEW.issue_id)
  );
END;
CREATE TRIGGER tag_record_exposure_immutable BEFORE UPDATE ON tag_record_exposures
BEGIN SELECT RAISE(ABORT,'record exposure immutable'); END;
