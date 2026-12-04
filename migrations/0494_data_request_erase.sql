-- Erase job hardening: a per-pass owner fence taken with the snapshot, files staged before the rows go,
-- a lease so runs do not overlap, and the provider wait marked on the request.
ALTER TABLE data_request_passes ADD COLUMN fence TEXT;
ALTER TABLE data_request_passes ADD COLUMN released_at INTEGER;
ALTER TABLE data_request_passes ADD COLUMN staged_keys TEXT;
ALTER TABLE data_requests ADD COLUMN erase_lease_until INTEGER;
ALTER TABLE data_requests ADD COLUMN erase_last_at INTEGER;
ALTER TABLE data_requests ADD COLUMN providers_slow_since INTEGER;
