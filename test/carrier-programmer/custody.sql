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

-- Private Test verifier journal. No tag key, raw tap or tenant payload is stored.
CREATE TABLE local_sun_heads (
  tag_id TEXT PRIMARY KEY NOT NULL,
  authority_id TEXT NOT NULL UNIQUE,
  generation INTEGER NOT NULL,
  start_ctr INTEGER NOT NULL,
  counter INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  sequence INTEGER NOT NULL DEFAULT 0,
  frozen_at INTEGER
);
CREATE TABLE local_sun_receipts (
  authority_id TEXT NOT NULL,
  sequence INTEGER NOT NULL,
  counter INTEGER NOT NULL,
  observed_at INTEGER NOT NULL,
  operation_digest TEXT NOT NULL UNIQUE,
  PRIMARY KEY(authority_id,sequence)
);
CREATE TRIGGER local_sun_receipt BEFORE INSERT ON local_sun_receipts
WHEN NOT EXISTS (SELECT 1 FROM local_sun_heads h WHERE h.authority_id=NEW.authority_id
  AND h.frozen_at IS NULL AND h.expires_at>NEW.observed_at AND h.counter<NEW.counter
  AND h.sequence+1=NEW.sequence AND NEW.sequence<=128
  AND NEW.observed_at>=coalesce((SELECT max(observed_at) FROM local_sun_receipts r
    WHERE r.authority_id=h.authority_id),0))
BEGIN SELECT RAISE(ABORT,'local SUN unavailable'); END;
CREATE TRIGGER local_sun_advance AFTER INSERT ON local_sun_receipts
BEGIN UPDATE local_sun_heads SET sequence=NEW.sequence,counter=NEW.counter
  WHERE authority_id=NEW.authority_id; END;
