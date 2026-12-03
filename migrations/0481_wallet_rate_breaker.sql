-- Per-credential rate breaker (D10c-02): one project-wide quota event holds back every tenant on the credential.
-- Integer ms; NULL means closed. Written by the operation finish step, read by the due list, the claim and the
-- stranded-revoke sweep.
ALTER TABLE wallet_credentials ADD COLUMN rate_limited_until INTEGER;
