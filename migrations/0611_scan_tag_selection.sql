-- User-bound tags page current ownership within the scanner's tenant and mode.
CREATE INDEX passes_tag_selection ON passes (org_id, mode, owner_user_id, id)
WHERE deleted_at IS NULL AND owner_user_id IS NOT NULL;
