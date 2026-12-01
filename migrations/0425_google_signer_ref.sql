-- MI1-8c: a brand's Google enrolment follows the org's. The system may record an enable, under its own job
-- purpose, only for a brand enrolment whose org enrolment is On and that no one has turned On or Off yet, of
-- an active brand whose issuer is neither retired nor revoked. Every other enable still needs the request purpose.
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
      OR (NEW.kind = 'revoke' AND g.purpose IN ('org_mode.wallet.enrolment_revoke',
        'org_mode.wallet.migration_resolve'))))
BEGIN SELECT RAISE(ABORT, 'wallet enrolment event does not match its grant'); END;

-- MI1-8c: the signer is per version, so clearing a credential's signer never changes how an older version reads.
-- A signer-referenced version may be resealed once, smaller, to drop a copy of the signer's key; a key reseal (0351's marks) stays allowed.
DROP TRIGGER wallet_credential_versions_no_update;
-- The backfill copies the credential's signer to its versions. A credential whose signer an own-key save already
-- cleared leaves its older versions NULL: no stored field tells a managed version from an own one, and marking an
-- own version would let the scrub drop its key. Accepted: production holds no such credential.
ALTER TABLE wallet_credential_versions ADD COLUMN signer_ref TEXT REFERENCES wallet_credentials (id);
UPDATE wallet_credential_versions SET signer_ref = (
  SELECT c.signer_ref FROM wallet_credentials c WHERE c.id = wallet_credential_versions.credential_id);
CREATE TRIGGER wallet_credential_versions_no_update BEFORE UPDATE ON wallet_credential_versions
WHEN NOT (NEW.id IS OLD.id AND NEW.credential_id IS OLD.credential_id AND NEW.identity_hash IS OLD.identity_hash
  AND NEW.card_map IS OLD.card_map AND NEW.created_at IS OLD.created_at AND NEW.signer_ref IS OLD.signer_ref
  AND ((NEW.kek_version > OLD.kek_version AND NEW.wrapped_dek IS NOT OLD.wrapped_dek
      AND NEW.iv IS OLD.iv AND NEW.ciphertext IS OLD.ciphertext)
    OR (OLD.signer_ref IS NOT NULL AND NEW.kek_version >= OLD.kek_version
      AND length(NEW.ciphertext) < length(OLD.ciphertext))
    OR (NEW.kek_version >= OLD.kek_version AND NEW.wrapped_dek IS NOT OLD.wrapped_dek
      AND NEW.iv IS NOT OLD.iv AND NEW.ciphertext IS NOT OLD.ciphertext
      AND EXISTS (SELECT 1 FROM key_reseal_marks m
        WHERE m.place = 'wallet_credential_versions' AND m.pk = NEW.id AND m.ciphertext = NEW.ciphertext))))
BEGIN SELECT RAISE(ABORT, 'immutable wallet credential version'); END;
CREATE INDEX wallet_credential_versions_signer ON wallet_credential_versions (signer_ref)
  WHERE signer_ref IS NOT NULL;
