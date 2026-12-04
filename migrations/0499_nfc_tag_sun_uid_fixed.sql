-- A SUN tag first read with its fixed ID is a fixed-ID tag: a later read that names no ID, or a random one, is a relay.
-- Tags enrolled before this stay 0 (unchecked) until they are enrolled again.
ALTER TABLE nfc_tag_sun ADD COLUMN uid_fixed INTEGER NOT NULL DEFAULT 0 CHECK (uid_fixed IN (0, 1));
