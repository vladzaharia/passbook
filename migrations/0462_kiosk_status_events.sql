-- Once-per-transition marks for the kiosk's scanner.status_changed events (offline, lookup_locked,
-- network_refused). Online clears offline_at. Set by conditional UPDATE, so each transition fires one event.
ALTER TABLE scan_kiosk_status ADD COLUMN offline_at INTEGER;
ALTER TABLE scan_kiosk_status ADD COLUMN network_refused_at INTEGER;
ALTER TABLE scan_kiosk_status ADD COLUMN locked_at INTEGER;
