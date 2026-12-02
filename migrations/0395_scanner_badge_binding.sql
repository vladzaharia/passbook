-- What a staff binding on a scanner was made with, and the step-up held on it. All nullable: a PIN
-- binding has no badge, no step-up and a null staff_level (the level is then derived from the PIN).
-- staff_via is the factor plus the PIN kind ("static", "rolling+personal", "pin"). staff_level is the
-- assurance level verified at bind. staff_step_level and staff_step_seen_at hold a step-up: seen_at
-- moves on a person's write only and lapses after 15 minutes idle. The unbind paths clear all seven.
-- staff_badge_credential_generation and staff_badge_lifecycle_generation are the pass's generations at
-- bind: a reissue, a rotate or a void moves them and ends the binding on the next request.
-- A deleted link nulls staff_badge_id; a binding with a badge via and no link id is not bound.
ALTER TABLE scanners ADD COLUMN staff_via TEXT;
ALTER TABLE scanners ADD COLUMN staff_badge_id TEXT REFERENCES scan_staff_badges (id) ON DELETE SET NULL;
ALTER TABLE scanners ADD COLUMN staff_level TEXT;
ALTER TABLE scanners ADD COLUMN staff_step_level TEXT;
ALTER TABLE scanners ADD COLUMN staff_step_seen_at INTEGER;
ALTER TABLE scanners ADD COLUMN staff_badge_credential_generation INTEGER;
ALTER TABLE scanners ADD COLUMN staff_badge_lifecycle_generation INTEGER;

-- A challenge counts the PIN tries made on it: three, then it is dead (D16 caps still count per person).
ALTER TABLE scan_badge_challenges ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;

-- What the first read fenced on, so the PIN step commits against it, not against a fresh read: the tag
-- binding, the pass's generations and the policy revision.
ALTER TABLE scan_badge_challenges ADD COLUMN binding_id TEXT;
ALTER TABLE scan_badge_challenges ADD COLUMN credential_generation INTEGER;
ALTER TABLE scan_badge_challenges ADD COLUMN lifecycle_generation INTEGER;
ALTER TABLE scan_badge_challenges ADD COLUMN config_revision INTEGER;
