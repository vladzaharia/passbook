-- The template version a print was made under; claim eligibility reads it, not the pass's current version.
ALTER TABLE pass_prints ADD COLUMN template_version TEXT;
