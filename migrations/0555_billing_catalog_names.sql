-- Feature brand names in published catalog version 1 (add-ons and comparison rows). The update triggers block published versions, so they are dropped for the updates and recreated as they were in 0265.
DROP TRIGGER catalog_addons_immutable_update;
DROP TRIGGER catalog_rows_immutable_update;
UPDATE catalog_addons SET name = 'TrueTag' WHERE version = 1 AND id = 'copy-proof-nfc';
UPDATE catalog_addons SET name = 'Operator and approvals' WHERE version = 1 AND id = 'desk-approvals';
UPDATE catalog_addons SET name = 'Marquee' WHERE version = 1 AND id = 'customer-screen';
UPDATE catalog_addons SET name = 'Lobby' WHERE version = 1 AND id = 'self-check-in';
UPDATE catalog_addons SET name = 'Lobby walk-ins and waivers' WHERE version = 1 AND id = 'kiosk-walk-ins';
UPDATE catalog_rows SET label = 'TrueTag' WHERE version = 1 AND label = 'Copy-proof NFC tags';
UPDATE catalog_rows SET label = 'Operator' WHERE version = 1 AND label = 'Desk console';
UPDATE catalog_rows SET label = 'Marquee' WHERE version = 1 AND label = 'Customer-facing screen';
UPDATE catalog_rows SET label = 'Lobby' WHERE version = 1 AND label = 'Self check-in kiosk';
UPDATE catalog_rows SET label = 'Lobby walk-ins and waivers' WHERE version = 1 AND label = 'Kiosk walk-ins and waivers';
CREATE TRIGGER catalog_addons_immutable_update BEFORE UPDATE ON catalog_addons WHEN (SELECT status FROM catalog_versions WHERE version = OLD.version) = 'published' OR (SELECT status FROM catalog_versions WHERE version = NEW.version) = 'published'
BEGIN SELECT RAISE(ABORT, 'published catalog versions are immutable'); END;
CREATE TRIGGER catalog_rows_immutable_update BEFORE UPDATE ON catalog_rows WHEN (SELECT status FROM catalog_versions WHERE version = OLD.version) = 'published' OR (SELECT status FROM catalog_versions WHERE version = NEW.version) = 'published'
BEGIN SELECT RAISE(ABORT, 'published catalog versions are immutable'); END;
