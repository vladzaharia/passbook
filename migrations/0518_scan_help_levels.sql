-- BL17-P2: the level a networked approval needs, the level it was decided at, and who is coming.
ALTER TABLE scan_help_requests ADD COLUMN needs_level TEXT;
ALTER TABLE scan_help_requests ADD COLUMN decided_level TEXT;
ALTER TABLE scan_help_requests ADD COLUMN coming_staff_id TEXT;
ALTER TABLE scan_help_requests ADD COLUMN coming_name TEXT;
ALTER TABLE scan_help_requests ADD COLUMN extended_at INTEGER;
