-- Holder push tokens are sealed (envelope encryption, the shape keys.rewrap and keys.reseal move).
-- push_token keeps the keyed digest used for lookups and grouping; the four envelope columns hold the
-- token APNs needs. A row with a NULL envelope is a legacy plain token: the apple.retention cron seals it.
ALTER TABLE devices ADD COLUMN kek_version INTEGER;
ALTER TABLE devices ADD COLUMN iv BLOB;
ALTER TABLE devices ADD COLUMN wrapped_dek BLOB;
ALTER TABLE devices ADD COLUMN ciphertext BLOB;
ALTER TABLE registrations ADD COLUMN kek_version INTEGER;
ALTER TABLE registrations ADD COLUMN iv BLOB;
ALTER TABLE registrations ADD COLUMN wrapped_dek BLOB;
ALTER TABLE registrations ADD COLUMN ciphertext BLOB;

-- Connection files in R2 are sealed under a per-file data key; the key is the envelope, kept here so
-- keys.rewrap, keys.reseal and the KEK retire check see it like any other envelope.
CREATE TABLE connection_file_keys (
  file_id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  kek_version INTEGER NOT NULL,
  iv BLOB NOT NULL,
  wrapped_dek BLOB NOT NULL,
  ciphertext BLOB NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX connection_file_keys_org ON connection_file_keys (org_id);
