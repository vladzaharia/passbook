-- A claim grant is delivered when its pkpass or Google link was actually served; only then is the print's
-- credential on a phone and a void or new code rotates it. A grant that expired unused leaves this null.
ALTER TABLE print_claim_grants ADD COLUMN delivered_at INTEGER;
