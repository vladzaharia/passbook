-- Remote kiosk pause (SD3, D26): when a Manager paused the device and who (first name). Null is running.
-- Volatile columns: pausing moves no epoch; the kiosk reads it on its heartbeat and a hub doorbell.
ALTER TABLE scanners ADD COLUMN paused_at INTEGER;
ALTER TABLE scanners ADD COLUMN paused_by TEXT;
