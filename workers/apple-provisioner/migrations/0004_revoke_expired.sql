-- 1 when the certificate was already expired (by Apple's expiration date) at revoke time. Such revokes are dead-certificate
-- cleanup: they do not count toward the daily revoke cap or the freeze.
ALTER TABLE asc_calls ADD COLUMN expired INTEGER NOT NULL DEFAULT 0;
ALTER TABLE asc_revocations ADD COLUMN expired INTEGER NOT NULL DEFAULT 0;
