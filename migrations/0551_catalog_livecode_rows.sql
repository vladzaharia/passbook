-- LiveCode and Branded LiveCode rows in published catalog version 1. The insert trigger blocks published versions, so it is dropped for the two inserts and recreated as it was in 0265.
DROP TRIGGER catalog_rows_immutable_insert;
INSERT INTO catalog_rows (version, ord, group_id, label, icon_key, cells, listed) VALUES
  (1, 104, 'door', 'LiveCode', 'live-code-door', '{"trial":{"kind":"no"},"starter":{"kind":"no"},"standard":{"kind":"yes"},"business":{"kind":"yes"},"premium":{"kind":"yes"},"enterprise":{"kind":"yes"}}', 1),
  (1, 105, 'brand', 'Branded LiveCode', 'live-code', '{"trial":{"kind":"no"},"starter":{"kind":"no"},"standard":{"kind":"no"},"business":{"kind":"yes"},"premium":{"kind":"yes"},"enterprise":{"kind":"yes"}}', 1);
CREATE TRIGGER catalog_rows_immutable_insert BEFORE INSERT ON catalog_rows WHEN (SELECT status FROM catalog_versions WHERE version = NEW.version) = 'published'
BEGIN SELECT RAISE(ABORT, 'published catalog versions are immutable'); END;
