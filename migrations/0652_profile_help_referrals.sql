CREATE TABLE profile_help_referrals (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode='test'),
  pass_id TEXT NOT NULL,
  attempt_id TEXT NOT NULL,
  scanner_id TEXT NOT NULL REFERENCES scanners(id),
  session_id TEXT NOT NULL REFERENCES scanning_sessions(id),
  staff_id TEXT REFERENCES scan_staff(id),
  staff_role TEXT CHECK (staff_role IS NULL OR staff_role IN ('door','desk','manager')),
  actor_digest TEXT NOT NULL,
  locator_hash TEXT NOT NULL UNIQUE,
  mint_key TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('open','used','cancelled')),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK (expires_at>created_at AND expires_at<=created_at+90000),
  exchange_key TEXT,
  help_id TEXT UNIQUE,
  consumed_at INTEGER,
  needs_level TEXT CHECK (needs_level IS NULL OR needs_level IN ('low','medium','high','top')),
  UNIQUE (org_id,mode,pass_id,id),
  UNIQUE (org_id,mode,attempt_id),
  FOREIGN KEY (org_id,mode,pass_id,attempt_id) REFERENCES profile_review_attempts(org_id,mode,pass_id,id) ON DELETE CASCADE
);
CREATE TRIGGER profile_help_referral_insert BEFORE INSERT ON profile_help_referrals
WHEN NEW.state<>'open' OR NEW.exchange_key IS NOT NULL OR NEW.help_id IS NOT NULL OR NEW.consumed_at IS NOT NULL OR NEW.needs_level IS NOT NULL
 OR NOT EXISTS (SELECT 1 FROM profile_review_attempts attempt WHERE attempt.org_id=NEW.org_id AND attempt.mode=NEW.mode AND attempt.pass_id=NEW.pass_id
   AND attempt.id=NEW.attempt_id AND attempt.scanner_id=NEW.scanner_id AND attempt.session_id=NEW.session_id AND attempt.actor_digest=NEW.actor_digest
   AND attempt.state IN ('waiting','closed') AND attempt.expires_at>=NEW.expires_at)
BEGIN SELECT RAISE(ABORT,'invalid profile referral'); END;
CREATE TRIGGER profile_help_referral_transition BEFORE UPDATE ON profile_help_referrals
WHEN NEW.id IS NOT OLD.id OR NEW.org_id IS NOT OLD.org_id OR NEW.mode IS NOT OLD.mode OR NEW.pass_id IS NOT OLD.pass_id
 OR NEW.attempt_id IS NOT OLD.attempt_id OR NEW.scanner_id IS NOT OLD.scanner_id OR NEW.session_id IS NOT OLD.session_id
 OR NEW.staff_id IS NOT OLD.staff_id OR NEW.staff_role IS NOT OLD.staff_role OR NEW.actor_digest IS NOT OLD.actor_digest
 OR NEW.locator_hash IS NOT OLD.locator_hash OR NEW.mint_key IS NOT OLD.mint_key OR NEW.created_at IS NOT OLD.created_at OR NEW.expires_at IS NOT OLD.expires_at
 OR NOT ((OLD.state='open' AND NEW.state='cancelled' AND NEW.exchange_key IS NULL AND NEW.help_id IS NULL AND NEW.consumed_at IS NULL AND NEW.needs_level IS NULL)
   OR (OLD.state='open' AND NEW.state='used' AND NEW.exchange_key IS NOT NULL AND NEW.help_id IS NOT NULL AND NEW.needs_level IS NOT NULL AND NEW.consumed_at>=NEW.created_at AND NEW.consumed_at<NEW.expires_at))
BEGIN SELECT RAISE(ABORT,'invalid profile referral transition'); END;
-- Dispatch is deliberately neutral: no pass, attempt, policy, customer or reason reaches help.
CREATE TRIGGER profile_help_referral_dispatch AFTER UPDATE OF state ON profile_help_referrals
WHEN OLD.state='open' AND NEW.state='used'
BEGIN
  INSERT INTO scan_help_requests (id,org_id,mode,session_id,requester_scanner_id,requester_staff_id,requester_role,
    kind,topic,needs,raised_at,expires_at,idempotency_key,needs_level)
  VALUES (NEW.help_id,NEW.org_id,NEW.mode,NEW.session_id,NEW.scanner_id,NEW.staff_id,NEW.staff_role,
    'help','scanner_help','manager',NEW.consumed_at,NEW.consumed_at+300000,NEW.id,NEW.needs_level);
END;
