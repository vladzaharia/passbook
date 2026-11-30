-- Remote sign-out (SD5, D28): who ended this device's staff binding, and when. The device shows
-- "Signed out by {first name}" until the next sign-in clears both. Volatile columns: they move no epoch.
ALTER TABLE scanners ADD COLUMN staff_ended_by TEXT;
ALTER TABLE scanners ADD COLUMN staff_ended_at INTEGER;
