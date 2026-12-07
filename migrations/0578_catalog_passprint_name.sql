-- The printed-pass row of published catalog version 1 is named PassPrint. The update trigger blocks published versions, so it is dropped for the update and recreated as it was in 0265.
DROP TRIGGER catalog_rows_immutable_update;
UPDATE catalog_rows SET label = 'PassPrint' WHERE version = 1 AND label = 'Paper tickets and cards';
CREATE TRIGGER catalog_rows_immutable_update BEFORE UPDATE ON catalog_rows WHEN (SELECT status FROM catalog_versions WHERE version = OLD.version) = 'published' OR (SELECT status FROM catalog_versions WHERE version = NEW.version) = 'published'
BEGIN SELECT RAISE(ABORT, 'published catalog versions are immutable'); END;
