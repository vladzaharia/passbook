-- MI1-8c: a brand's Google enrolment follows the org's. The system may record an enable, under its own job
-- purpose, only for a brand enrolment whose org enrolment is On. Every other enable still needs the request purpose.
DROP TRIGGER wallet_enrolment_events_purpose;
CREATE TRIGGER wallet_enrolment_events_purpose BEFORE INSERT ON wallet_enrolment_events
WHEN NEW.kind IN ('source', 'enable', 'revoke') AND NOT EXISTS (
  SELECT 1 FROM authority_grants g WHERE g.org_id = NEW.org_id AND g.mode = NEW.mode
    AND ((NEW.kind = 'source' AND g.purpose IN ('org_mode.wallet.enrolment_source',
        'org_mode.wallet.migration_resolve', 'org_mode.job.wallet.credential_migrate'))
      OR (NEW.kind = 'enable' AND g.purpose = 'org_mode.wallet.enrolment_enable')
      OR (NEW.kind = 'enable' AND g.purpose = 'org_mode.job.wallet.brand_enrolment_enable'
        AND g.principal GLOB 'system:*' AND EXISTS (
          SELECT 1 FROM wallet_provider_accounts b JOIN wallet_provider_accounts o
            ON o.org_id = b.org_id AND o.mode = b.mode AND o.provider = b.provider AND o.brand_id IS NULL
          WHERE b.id = NEW.account_id AND b.brand_id IS NOT NULL AND o.enabled_at IS NOT NULL
            AND o.revoked_at IS NULL AND o.platform_hold_at IS NULL))
      OR (NEW.kind = 'revoke' AND g.purpose IN ('org_mode.wallet.enrolment_revoke',
        'org_mode.wallet.migration_resolve'))))
BEGIN SELECT RAISE(ABORT, 'wallet enrolment event does not match its grant'); END;

-- MI1-8c: INSERT OR REPLACE deletes then inserts, which skips the UPDATE-only binding trigger. The old row is
-- still visible here, so a replace cannot move an instance to another account.
CREATE TRIGGER wallet_provider_instances_account_replace BEFORE INSERT ON wallet_provider_instances
WHEN EXISTS (SELECT 1 FROM wallet_provider_instances o WHERE o.id = NEW.id AND o.account_id IS NOT NEW.account_id)
BEGIN SELECT RAISE(ABORT, 'provider instance binding is immutable'); END;
