-- Staff training SK3: Require practice per session, and the practice manager Sam as a flagged staff row.
-- `require_practice` is Off, Offer or Required; Required refuses Live staff sign-in until the round is Practised.
-- `scan_staff.practice` marks Sam Practice, the one practice manager per org. Its PIN hash is of a random secret,
-- so no PIN signs it in or approves as it, Live or Test; only the practice responder and the practice PIN path name it.
ALTER TABLE scanning_sessions ADD COLUMN require_practice TEXT NOT NULL DEFAULT 'offer' CHECK (require_practice IN ('off', 'offer', 'required'));
ALTER TABLE scan_staff ADD COLUMN practice INTEGER NOT NULL DEFAULT 0 CHECK (practice IN (0, 1));
CREATE UNIQUE INDEX scan_staff_practice_one ON scan_staff (org_id) WHERE practice = 1;
