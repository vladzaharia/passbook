-- Add-to-phone claims for printed tickets (print-cards 4.3). print_code_global is the keyed HMAC of the code
-- alone (the claim page knows no org); claimed_at marks the one claim a print may have. Both are written for
-- new prints only. The code is never stored.
ALTER TABLE pass_prints ADD COLUMN print_code_global TEXT CHECK (print_code_global IS NULL OR (length(print_code_global) = 64 AND print_code_global NOT GLOB '*[^0-9a-f]*'));
ALTER TABLE pass_prints ADD COLUMN claimed_at INTEGER;
CREATE UNIQUE INDEX pass_prints_global ON pass_prints (print_code_global) WHERE print_code_global IS NOT NULL;

-- A claim's single-use download grant: valid for 10 minutes, stored hashed. A void or reprint of the print
-- (any status change away from active) deletes the grants not yet used.
CREATE TABLE print_claim_grants (
  id TEXT PRIMARY KEY,
  print_id TEXT NOT NULL REFERENCES pass_prints (id) ON DELETE CASCADE,
  grant_hash TEXT NOT NULL UNIQUE CHECK (length(grant_hash) = 64 AND grant_hash NOT GLOB '*[^0-9a-f]*'),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);
CREATE INDEX print_claim_grants_print ON print_claim_grants (print_id);

CREATE TRIGGER print_claim_grants_cancel AFTER UPDATE OF status ON pass_prints
WHEN OLD.status = 'active' AND NEW.status != 'active'
BEGIN
  DELETE FROM print_claim_grants WHERE print_id = NEW.id AND used_at IS NULL;
END;
