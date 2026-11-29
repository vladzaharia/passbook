-- The version an edit starts from. Version rows are content-addressed (identical content adds no
-- row) and a rollback moves `active_version` without adding one, so no row order says which version
-- is the head. Every save, deduplicated or not, and every rollback sets it.
ALTER TABLE templates ADD COLUMN head_version TEXT;

UPDATE templates SET head_version = COALESCE(
  active_version,
  (SELECT v.version FROM template_versions v WHERE v.template_id = templates.id
   ORDER BY v.created_at DESC, v.version DESC LIMIT 1)
);
