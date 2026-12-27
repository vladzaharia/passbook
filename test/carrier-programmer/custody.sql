CREATE TABLE carrier_seals (
  id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('intended', 'admin', 'session', 'meta', 'verifier', 'receipt')),
  revision INTEGER NOT NULL,
  expires_at INTEGER,
  kek_version INTEGER NOT NULL,
  iv BLOB NOT NULL,
  wrapped_dek BLOB NOT NULL,
  ciphertext BLOB NOT NULL,
  PRIMARY KEY (id, kind),
  CHECK ((kind = 'session') = (expires_at IS NOT NULL)),
  CHECK (length(iv) = 12 AND length(wrapped_dek) = 60)
);
