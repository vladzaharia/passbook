-- A direct revoked or revoking insert needs the release proof too: it could later become active without it.
DROP TRIGGER wallet_provider_generation_insert_guard;
CREATE TRIGGER wallet_provider_generation_insert_guard BEFORE INSERT ON wallet_provider_instances
WHEN (NEW.channel_epoch = 1 AND (NEW.retirement_requested_at IS NOT NULL
    OR NOT EXISTS (SELECT 1 FROM credential_ref_keyset keyset WHERE keyset.id = 1
      AND keyset.commitment = NEW.credential_keyset_commitment)))
  OR (NOT EXISTS (SELECT 1 FROM wallet_provider_releases release WHERE release.provider = NEW.provider
      AND release.mode = NEW.mode AND release.state = 'released')
    AND (NEW.channel_epoch != 1 OR NEW.lifecycle != 'blocked' OR NOT EXISTS (
      SELECT 1 FROM passes p WHERE p.id = NEW.pass_id AND p.org_id = NEW.org_id AND p.mode = NEW.mode
        AND NEW.credential_generation > 1
        AND p.credential_generation = NEW.credential_generation
        AND EXISTS (SELECT 1 FROM pass_credential_transfers pending WHERE pending.pass_id = p.id
          AND pending.org_id = p.org_id AND pending.mode = p.mode AND pending.state = 'pending'
          AND pending.target_generation = NEW.credential_generation)
        AND NOT EXISTS (SELECT 1 FROM pass_credential_transfers t
          WHERE t.pass_id = p.id AND t.target_generation = NEW.credential_generation AND t.state = 'completed')
        AND NOT EXISTS (SELECT 1 FROM wallet_provider_instances current
          WHERE current.pass_id = p.id AND current.provider = NEW.provider
            AND current.credential_generation = NEW.credential_generation)
    )))
  OR (NEW.channel_epoch = 1 AND NEW.lifecycle IN ('active', 'revoking', 'revoked') AND NOT EXISTS (
    SELECT 1 FROM wallet_provider_accounts a
    JOIN template_releases r ON r.id = NEW.identity_projection_release_id
      AND r.org_id = NEW.org_id AND r.mode = NEW.mode AND r.provider = NEW.provider AND r.source = 'approved'
    JOIN template_candidates c ON c.id = r.candidate_id AND c.provider_account_id = a.id
      AND c.provider_account_epoch = a.authority_epoch
    WHERE a.id = NEW.account_id AND a.org_id = NEW.org_id AND a.mode = NEW.mode AND a.provider = NEW.provider
      AND COALESCE(a.credential_id, a.credential_source_id) IS NOT NULL AND a.revoked_at IS NULL))
BEGIN SELECT RAISE(ABORT, 'provider issuance is unavailable'); END;
