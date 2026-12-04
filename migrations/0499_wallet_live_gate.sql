-- Live enable no longer needs a Test round trip (owner, 2026-12-04); the round-trip columns stay and still record one.
DROP TRIGGER IF EXISTS wallet_enrolments_enable_round_trip;
