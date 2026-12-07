-- Whether the refusal on a scan row is one an override can lift; null and 0 mean no.
ALTER TABLE scans ADD COLUMN refusal_overridable INTEGER;
