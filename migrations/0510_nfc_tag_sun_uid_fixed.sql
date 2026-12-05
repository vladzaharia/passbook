-- A SUN tag programmed here, or read once with its fixed ID, is a fixed-ID tag: a later read that names no ID, or a random one, is a relay.
-- Tags that predate this stay 0 (unchecked) until a verified read names their ID.
ALTER TABLE nfc_tag_sun ADD COLUMN uid_fixed INTEGER NOT NULL DEFAULT 0 CHECK (uid_fixed IN (0, 1));
