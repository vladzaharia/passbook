-- Holder push tokens are sealed (envelope encryption). push_token keeps the keyed digest used for
-- lookups and grouping; push_token_sealed holds the token APNs needs. A row with no sealed copy is
-- a legacy plain token and is replaced when the phone registers again.
ALTER TABLE devices ADD COLUMN push_token_sealed TEXT;
ALTER TABLE registrations ADD COLUMN push_token_sealed TEXT;
