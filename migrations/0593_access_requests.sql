-- Requests to join PassBook from the site's Request access form. The state shown (pending, invited, done, declined) is
-- derived from `status` and the platform invitations that carry `access_request_id`.
CREATE TABLE access_requests (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL CHECK (length(email) BETWEEN 3 AND 254 AND email = lower(email)),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  org_name TEXT NOT NULL CHECK (length(org_name) BETWEEN 1 AND 160),
  role TEXT CHECK (role IS NULL OR length(role) BETWEEN 1 AND 120),
  org_url TEXT CHECK (org_url IS NULL OR (length(org_url) BETWEEN 8 AND 300 AND (org_url GLOB 'http://*' OR org_url GLOB 'https://*'))),
  size TEXT NOT NULL CHECK (size IN ('under-500','500-5000','5000-50000','over-50000','unsure')),
  plan TEXT NOT NULL CHECK (plan IN ('trial','starter','standard','business','premium','enterprise','unsure')),
  purpose TEXT NOT NULL CHECK (length(purpose) BETWEEN 1 AND 60),
  message TEXT NOT NULL DEFAULT '' CHECK (length(message) <= 600),
  time_zone TEXT NOT NULL CHECK (length(time_zone) BETWEEN 1 AND 64),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','declined','done')),
  submit_count INTEGER NOT NULL DEFAULT 1 CHECK (submit_count >= 1),
  created_at INTEGER NOT NULL,
  last_submitted_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  declined_at INTEGER,
  decline_mail TEXT NOT NULL DEFAULT 'none' CHECK (decline_mail IN ('none','sent','failed')),
  done_at INTEGER,
  CHECK ((status = 'declined') = (declined_at IS NOT NULL)),
  CHECK ((status = 'done') = (done_at IS NOT NULL))
);
-- One pending row per address; a resubmit after decline or done starts a new row.
CREATE UNIQUE INDEX access_requests_open_email ON access_requests(email) WHERE status = 'open';
CREATE INDEX access_requests_email ON access_requests(email);
CREATE INDEX access_requests_list ON access_requests(status, created_at DESC, id);
CREATE INDEX access_requests_declined ON access_requests(declined_at) WHERE declined_at IS NOT NULL;
CREATE INDEX access_requests_done ON access_requests(done_at) WHERE done_at IS NOT NULL;

-- No foreign key: invitation rows are kept forever while a request is deleted by retention or by an admin.
ALTER TABLE platform_invitations ADD COLUMN access_request_id TEXT;
CREATE INDEX platform_invitations_access_request ON platform_invitations(access_request_id)
  WHERE access_request_id IS NOT NULL;

-- The link never changes once set.
DROP TRIGGER platform_invitations_immutable;
CREATE TRIGGER platform_invitations_immutable BEFORE UPDATE ON platform_invitations
WHEN NEW.id IS NOT OLD.id OR NEW.email IS NOT OLD.email OR NEW.token_hash IS NOT OLD.token_hash
  OR NEW.groups IS NOT OLD.groups OR NEW.developer IS NOT OLD.developer OR NEW.personal IS NOT OLD.personal
  OR NEW.platform_admin IS NOT OLD.platform_admin
  OR NEW.name IS NOT OLD.name OR NEW.support IS NOT OLD.support
  OR NEW.org_invitation_id IS NOT OLD.org_invitation_id OR NEW.new_org IS NOT OLD.new_org
  OR NEW.org_staff IS NOT OLD.org_staff OR NEW.more_orgs IS NOT OLD.more_orgs
  OR NEW.access_request_id IS NOT OLD.access_request_id
  OR NEW.created_by_user IS NOT OLD.created_by_user OR NEW.created_by_key IS NOT OLD.created_by_key
  OR NEW.created_at IS NOT OLD.created_at OR NEW.expires_at IS NOT OLD.expires_at
  OR NEW.claim_until < OLD.claim_until
  OR (OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS NOT OLD.revoked_at)
  OR (OLD.accepted_at IS NOT NULL AND NEW.accepted_at IS NOT OLD.accepted_at)
  OR (OLD.accepted_subject IS NOT NULL AND NEW.accepted_subject IS NOT OLD.accepted_subject)
  OR (OLD.accepted_at IS NOT NULL AND NEW.accepted_org_id IS NOT OLD.accepted_org_id)
  OR (OLD.swept_at IS NOT NULL AND NEW.swept_at IS NOT OLD.swept_at)
BEGIN SELECT RAISE(ABORT, 'immutable platform invitation'); END;
