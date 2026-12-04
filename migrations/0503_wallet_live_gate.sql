-- Live enable no longer needs a Test round trip (owner, 2026-12-04); the round-trip columns stay and still record one.
DROP TRIGGER IF EXISTS wallet_enrolments_enable_round_trip;
-- With no round trip left, the default job's enable branch is Test only: a Live default row stays Off until an admin
-- turns it On under org_mode.wallet.enrolment_enable. Every other branch is 0460's, verbatim.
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
          JOIN brands br ON br.id = b.brand_id AND br.status = 'active'
          JOIN wallet_credentials bc ON bc.id = b.credential_source_id AND bc.retired_at IS NULL
            AND bc.revoked_at IS NULL
          WHERE b.id = NEW.account_id AND o.enabled_at IS NOT NULL
            AND o.revoked_at IS NULL AND o.platform_hold_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM wallet_enrolment_events e WHERE e.account_id = b.id
              AND e.kind IN ('enable', 'disable'))))
      -- WP2: the system may name the platform source of an org enrolment it creates, as that row's first event.
      OR (NEW.kind = 'source' AND g.purpose = 'org_mode.job.wallet.enrolment_default'
        AND g.principal GLOB 'system:*' AND NEW.actor_type = 'system' AND NEW.reason = 'default'
        AND NEW.enrolment_revision = 1
        AND EXISTS (SELECT 1 FROM wallet_provider_accounts a JOIN wallet_credentials c ON c.id = NEW.credential_id
          WHERE a.id = NEW.account_id AND a.brand_id IS NULL AND a.credential_id IS NULL
            AND a.credential_source_id IS NULL AND a.enrolment_revision = 0
            AND c.scope = 'platform' AND c.mode = a.mode AND c.provider = a.provider)
        AND NOT EXISTS (SELECT 1 FROM wallet_enrolment_events e WHERE e.account_id = NEW.account_id))
      -- WP2: and turn it On, while its only history is that event.
      OR (NEW.kind = 'enable' AND g.purpose = 'org_mode.job.wallet.enrolment_default' AND NEW.mode = 'test'
        AND g.principal GLOB 'system:*' AND NEW.actor_type = 'system'
        AND EXISTS (SELECT 1 FROM wallet_provider_accounts a
          JOIN wallet_credentials c ON c.id = a.credential_source_id AND c.scope = 'platform'
          WHERE a.id = NEW.account_id AND a.brand_id IS NULL AND a.credential_id IS NULL)
        AND NOT EXISTS (SELECT 1 FROM wallet_enrolment_events e WHERE e.account_id = NEW.account_id
          AND NOT (e.kind = 'source' AND e.actor_type = 'system' AND e.reason IS 'default')))
      OR (NEW.kind = 'revoke' AND g.purpose IN ('org_mode.wallet.enrolment_revoke',
        'org_mode.wallet.migration_resolve'))))
BEGIN SELECT RAISE(ABORT, 'wallet enrolment event does not match its grant'); END;
