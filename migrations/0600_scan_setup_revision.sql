-- Moves only when a setup field is saved (name, settings, event, role, templates, watch), never on device activity.
ALTER TABLE scanners ADD COLUMN setup_revision INTEGER NOT NULL DEFAULT 0;
