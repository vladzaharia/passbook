-- The template a print was made under, with its version: a version label is only meaningful beside its template. Older rows stay null.
ALTER TABLE pass_prints ADD COLUMN template_id TEXT;
