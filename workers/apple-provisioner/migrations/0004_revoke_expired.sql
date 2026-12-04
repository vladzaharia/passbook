-- asc_freeze (0003) now trips on two revokes of live certificates within 7 days; 0003's header predates that.
-- 1 when the certificate was already expired (by Apple's expiration date) at revoke time. Such revokes are dead-certificate
-- cleanup: they do not count toward the daily revoke cap or the freeze.
ALTER TABLE asc_calls ADD COLUMN expired INTEGER NOT NULL DEFAULT 0;
ALTER TABLE asc_revocations ADD COLUMN expired INTEGER NOT NULL DEFAULT 0;
