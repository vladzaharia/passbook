-- Addresses that get no more mail from the platform's deps mailer (pass and bundle mail). Keyed by the
-- recipientKey digest (keyed, canonical mailbox): no address is stored. scope 'org' is one org's opt-out
-- (the holder's unsubscribe link); 'platform' blocks every org. Sign-in mail never reads this table.
CREATE TABLE email_suppressions (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL CHECK (scope IN ('org', 'platform')),
  org_id TEXT REFERENCES orgs (id),
  recipient_key TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('unsubscribe', 'bounce', 'complaint', 'manual')),
  created_at INTEGER NOT NULL,
  CHECK ((scope = 'org') = (org_id IS NOT NULL))
);
CREATE UNIQUE INDEX email_suppressions_org ON email_suppressions (org_id, recipient_key) WHERE scope = 'org';
CREATE UNIQUE INDEX email_suppressions_platform ON email_suppressions (recipient_key) WHERE scope = 'platform';
