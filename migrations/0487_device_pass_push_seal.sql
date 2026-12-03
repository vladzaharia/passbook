-- Workbench device-pass phone push tokens are sealed like holder push tokens (0486): push_token keeps the
-- keyed digest, the four envelope columns hold the token APNs needs. A row with a NULL envelope is a legacy
-- plain token: the device_passes.sweep cron seals it.
ALTER TABLE device_pass_devices ADD COLUMN kek_version INTEGER;
ALTER TABLE device_pass_devices ADD COLUMN iv BLOB;
ALTER TABLE device_pass_devices ADD COLUMN wrapped_dek BLOB;
ALTER TABLE device_pass_devices ADD COLUMN ciphertext BLOB;
