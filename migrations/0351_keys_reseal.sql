-- Cron keys.reseal (D19b-03): after a KEK compromise every envelope is decrypted and sealed again under a
-- fresh DEK and the current KEK. The immutability triggers below only allowed the rewrap shape (iv and
-- ciphertext kept); each now also allows the reseal shape (iv, wrapped DEK and ciphertext all new, KEK not
-- lower, every other column kept), and only for a row the reseal batch marked with the exact new ciphertext.
-- A mark lives inside one D1 batch: the batch inserts it, updates the row, and deletes it again.
CREATE TABLE key_reseal_marks (
  place TEXT NOT NULL,
  pk TEXT NOT NULL,
  ciphertext BLOB NOT NULL,
  PRIMARY KEY (place, pk)
) WITHOUT ROWID;

DROP TRIGGER signing_identity_revision_credential_update;
CREATE TRIGGER signing_identity_revision_credential_update AFTER UPDATE OF
  org_id, kind, kek_version, iv, wrapped_dek, ciphertext, fingerprint
ON credentials
WHEN (OLD.org_id IS NOT NEW.org_id OR OLD.kind IS NOT NEW.kind
  OR OLD.kek_version IS NOT NEW.kek_version OR OLD.iv IS NOT NEW.iv
  OR OLD.wrapped_dek IS NOT NEW.wrapped_dek OR OLD.ciphertext IS NOT NEW.ciphertext
  OR OLD.fingerprint IS NOT NEW.fingerprint)
  AND NOT (NEW.kek_version > OLD.kek_version AND NEW.wrapped_dek IS NOT OLD.wrapped_dek
    AND NEW.iv IS OLD.iv AND NEW.ciphertext IS OLD.ciphertext AND NEW.org_id IS OLD.org_id
    AND NEW.kind IS OLD.kind AND NEW.fingerprint IS OLD.fingerprint)
  AND NOT (NEW.kek_version >= OLD.kek_version AND NEW.wrapped_dek IS NOT OLD.wrapped_dek
    AND NEW.iv IS NOT OLD.iv AND NEW.ciphertext IS NOT OLD.ciphertext AND NEW.org_id IS OLD.org_id
    AND NEW.kind IS OLD.kind AND NEW.fingerprint IS OLD.fingerprint
    AND EXISTS (SELECT 1 FROM key_reseal_marks m
      WHERE m.place = 'credentials' AND m.pk = NEW.id AND m.ciphertext = NEW.ciphertext))
  AND EXISTS (SELECT 1 FROM signing_identities WHERE credential_id = NEW.id)
BEGIN
  UPDATE signing_identity_revision_sequence SET revision = revision + 1 WHERE id = 1;
  UPDATE signing_identities SET revision = (SELECT revision FROM signing_identity_revision_sequence WHERE id = 1)
    WHERE credential_id = NEW.id;
END;

DROP TRIGGER wallet_provider_credentials_no_update;
CREATE TRIGGER wallet_provider_credentials_no_update BEFORE UPDATE ON wallet_provider_credentials
WHEN NOT (NEW.kek_version > OLD.kek_version AND NEW.wrapped_dek IS NOT OLD.wrapped_dek
  AND NEW.iv IS OLD.iv AND NEW.ciphertext IS OLD.ciphertext AND NEW.id IS OLD.id
  AND NEW.account_id IS OLD.account_id AND NEW.org_id IS OLD.org_id AND NEW.mode IS OLD.mode
  AND NEW.provider IS OLD.provider AND NEW.created_at IS OLD.created_at
  AND NEW.identity_hash IS OLD.identity_hash)
  AND NOT (NEW.kek_version >= OLD.kek_version AND NEW.wrapped_dek IS NOT OLD.wrapped_dek
  AND NEW.iv IS NOT OLD.iv AND NEW.ciphertext IS NOT OLD.ciphertext AND NEW.id IS OLD.id
  AND NEW.account_id IS OLD.account_id AND NEW.org_id IS OLD.org_id AND NEW.mode IS OLD.mode
  AND NEW.provider IS OLD.provider AND NEW.created_at IS OLD.created_at
  AND NEW.identity_hash IS OLD.identity_hash
  AND EXISTS (SELECT 1 FROM key_reseal_marks m
    WHERE m.place = 'wallet_provider_credentials' AND m.pk = NEW.id AND m.ciphertext = NEW.ciphertext))
BEGIN SELECT RAISE(ABORT, 'immutable wallet provider credential'); END;

DROP TRIGGER pass_credential_transfer_payload_no_update;
CREATE TRIGGER pass_credential_transfer_payload_no_update BEFORE UPDATE ON pass_credential_transfer_payloads
WHEN NOT (NEW.kek_version > OLD.kek_version AND NEW.wrapped_dek IS NOT OLD.wrapped_dek
  AND NEW.iv IS OLD.iv AND NEW.ciphertext IS OLD.ciphertext AND NEW.transfer_id IS OLD.transfer_id)
  AND NOT (NEW.kek_version >= OLD.kek_version AND NEW.wrapped_dek IS NOT OLD.wrapped_dek
  AND NEW.iv IS NOT OLD.iv AND NEW.ciphertext IS NOT OLD.ciphertext AND NEW.transfer_id IS OLD.transfer_id
  AND EXISTS (SELECT 1 FROM key_reseal_marks m
    WHERE m.place = 'pass_credential_transfer_payloads' AND m.pk = NEW.transfer_id
      AND m.ciphertext = NEW.ciphertext))
BEGIN SELECT RAISE(ABORT, 'credential transfer payload is immutable'); END;

DROP TRIGGER wallet_credential_versions_no_update;
CREATE TRIGGER wallet_credential_versions_no_update BEFORE UPDATE ON wallet_credential_versions
WHEN NOT (NEW.kek_version > OLD.kek_version AND NEW.wrapped_dek IS NOT OLD.wrapped_dek
  AND NEW.iv IS OLD.iv AND NEW.ciphertext IS OLD.ciphertext AND NEW.id IS OLD.id
  AND NEW.credential_id IS OLD.credential_id AND NEW.identity_hash IS OLD.identity_hash
  AND NEW.card_map IS OLD.card_map AND NEW.created_at IS OLD.created_at)
  AND NOT (NEW.kek_version >= OLD.kek_version AND NEW.wrapped_dek IS NOT OLD.wrapped_dek
  AND NEW.iv IS NOT OLD.iv AND NEW.ciphertext IS NOT OLD.ciphertext AND NEW.id IS OLD.id
  AND NEW.credential_id IS OLD.credential_id AND NEW.identity_hash IS OLD.identity_hash
  AND NEW.card_map IS OLD.card_map AND NEW.created_at IS OLD.created_at
  AND EXISTS (SELECT 1 FROM key_reseal_marks m
    WHERE m.place = 'wallet_credential_versions' AND m.pk = NEW.id AND m.ciphertext = NEW.ciphertext))
BEGIN SELECT RAISE(ABORT, 'immutable wallet credential version'); END;

DROP TRIGGER wallet_provider_accounts_hmac_immutable;
CREATE TRIGGER wallet_provider_accounts_hmac_immutable
BEFORE UPDATE OF hmac_kek_version, hmac_iv, hmac_wrapped_dek, hmac_ciphertext ON wallet_provider_accounts
WHEN OLD.hmac_ciphertext IS NOT NULL AND NOT (NEW.hmac_kek_version > OLD.hmac_kek_version
  AND NEW.hmac_wrapped_dek IS NOT OLD.hmac_wrapped_dek AND NEW.hmac_iv IS OLD.hmac_iv
  AND NEW.hmac_ciphertext IS OLD.hmac_ciphertext)
  AND NOT (NEW.hmac_kek_version >= OLD.hmac_kek_version
  AND NEW.hmac_wrapped_dek IS NOT OLD.hmac_wrapped_dek AND NEW.hmac_iv IS NOT OLD.hmac_iv
  AND NEW.hmac_ciphertext IS NOT OLD.hmac_ciphertext AND NEW.hmac_ciphertext IS NOT NULL
  AND EXISTS (SELECT 1 FROM key_reseal_marks m
    WHERE m.place = 'wallet_provider_accounts' AND m.pk = NEW.id AND m.ciphertext = NEW.hmac_ciphertext))
BEGIN SELECT RAISE(ABORT, 'immutable wallet account hmac key'); END;

DROP TRIGGER wallet_google_messages_settled_final;
CREATE TRIGGER wallet_google_messages_settled_final BEFORE UPDATE ON wallet_google_messages
WHEN OLD.state IN ('notified', 'text', 'failed', 'unknown', 'superseded')
  AND (NEW.state IS NOT OLD.state OR NEW.reason IS NOT OLD.reason OR NEW.http_status IS NOT OLD.http_status
    OR NEW.tries IS NOT OLD.tries OR NEW.notify IS NOT OLD.notify OR NEW.settled_at IS NOT OLD.settled_at
    OR NEW.operation_id IS NOT OLD.operation_id OR NEW.created_at IS NOT OLD.created_at
    OR ((NEW.iv IS NOT OLD.iv OR NEW.ciphertext IS NOT OLD.ciphertext)
      AND NOT (NEW.kek_version >= OLD.kek_version AND NEW.wrapped_dek IS NOT OLD.wrapped_dek
        AND NEW.iv IS NOT OLD.iv AND NEW.ciphertext IS NOT OLD.ciphertext
        AND EXISTS (SELECT 1 FROM key_reseal_marks m
          WHERE m.place = 'wallet_google_messages' AND m.pk = NEW.id AND m.ciphertext = NEW.ciphertext))))
BEGIN SELECT RAISE(ABORT, 'google message is settled'); END;

DROP TRIGGER webhook_endpoint_secrets_immutable;
CREATE TRIGGER webhook_endpoint_secrets_immutable BEFORE UPDATE ON webhook_endpoint_secrets
WHEN NEW.id IS NOT OLD.id OR NEW.endpoint_id IS NOT OLD.endpoint_id OR NEW.org_id IS NOT OLD.org_id
  OR NEW.mode IS NOT OLD.mode
  OR ((NEW.iv IS NOT OLD.iv OR NEW.ciphertext IS NOT OLD.ciphertext)
    AND NOT (NEW.kek_version >= OLD.kek_version AND NEW.wrapped_dek IS NOT OLD.wrapped_dek
      AND NEW.iv IS NOT OLD.iv AND NEW.ciphertext IS NOT OLD.ciphertext
      AND EXISTS (SELECT 1 FROM key_reseal_marks m
        WHERE m.place = 'webhook_endpoint_secrets' AND m.pk = NEW.id AND m.ciphertext = NEW.ciphertext)))
  OR NEW.created_at IS NOT OLD.created_at
  OR (OLD.expires_at IS NOT NULL AND (NEW.expires_at IS NULL OR NEW.expires_at > OLD.expires_at))
BEGIN SELECT RAISE(ABORT, 'immutable webhook secret'); END;

DROP TRIGGER nfc_tag_keys_update;
CREATE TRIGGER nfc_tag_keys_update BEFORE UPDATE ON nfc_tag_keys
BEGIN
  SELECT RAISE(ABORT, 'tag_key_fixed') WHERE NEW.id IS NOT OLD.id OR NEW.keyset_id IS NOT OLD.keyset_id
    OR NEW.version IS NOT OLD.version OR NEW.created_at IS NOT OLD.created_at
    OR ((NEW.iv IS NOT OLD.iv OR NEW.ciphertext IS NOT OLD.ciphertext
        OR NEW.kek_version IS NOT OLD.kek_version OR NEW.wrapped_dek IS NOT OLD.wrapped_dek)
      AND NOT (NEW.kek_version > OLD.kek_version AND NEW.wrapped_dek IS NOT OLD.wrapped_dek
        AND NEW.iv IS OLD.iv AND NEW.ciphertext IS OLD.ciphertext)
      AND NOT (NEW.kek_version >= OLD.kek_version AND NEW.wrapped_dek IS NOT OLD.wrapped_dek
        AND NEW.iv IS NOT OLD.iv AND NEW.ciphertext IS NOT OLD.ciphertext
        AND NEW.state IS OLD.state AND NEW.state_at IS OLD.state_at AND NEW.revoked_at IS OLD.revoked_at
        AND EXISTS (SELECT 1 FROM key_reseal_marks m
          WHERE m.place = 'nfc_tag_keys' AND m.pk = NEW.id AND m.ciphertext = NEW.ciphertext)));
  SELECT RAISE(ABORT, 'tag_key_revoked') WHERE NEW.revoked_at IS NOT OLD.revoked_at
    AND NOT (OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL
      AND OLD.state IN ('active', 'retiring') AND NEW.state = 'retired');
  SELECT RAISE(ABORT, 'tag_key_state') WHERE NOT (NEW.state = OLD.state
    OR (OLD.state = 'active' AND NEW.state = 'retiring')
    OR (OLD.state = 'retiring' AND NEW.state = 'retired')
    OR (OLD.state = 'active' AND NEW.state = 'retired' AND (NEW.revoked_at IS NOT NULL OR EXISTS (
      SELECT 1 FROM nfc_tag_keysets k WHERE k.id = OLD.keyset_id AND k.disabled_at IS NOT NULL))));
  SELECT RAISE(ABORT, 'tag_key_in_use') WHERE NEW.state = 'retired' AND OLD.state <> 'retired'
    AND NEW.revoked_at IS NULL
    AND EXISTS (SELECT 1 FROM nfc_tag_sun s WHERE s.keyset_id = OLD.keyset_id AND s.key_version = OLD.version)
    AND NOT EXISTS (SELECT 1 FROM nfc_tag_keysets k WHERE k.id = OLD.keyset_id AND k.disabled_at IS NOT NULL);
END;

DROP TRIGGER nfc_tag_admin_keys_update;
CREATE TRIGGER nfc_tag_admin_keys_update BEFORE UPDATE ON nfc_tag_admin_keys
BEGIN
  SELECT RAISE(ABORT, 'admin_keys_fixed') WHERE NEW.tag_id IS NOT OLD.tag_id OR NEW.keyset_id IS NOT OLD.keyset_id
    OR NEW.key_version IS NOT OLD.key_version OR NEW.created_at IS NOT OLD.created_at
    OR ((NEW.iv IS NOT OLD.iv OR NEW.ciphertext IS NOT OLD.ciphertext
        OR NEW.kek_version IS NOT OLD.kek_version OR NEW.wrapped_dek IS NOT OLD.wrapped_dek)
      AND NOT (NEW.kek_version > OLD.kek_version AND NEW.wrapped_dek IS NOT OLD.wrapped_dek
        AND NEW.iv IS OLD.iv AND NEW.ciphertext IS OLD.ciphertext)
      AND NOT (NEW.kek_version >= OLD.kek_version AND NEW.wrapped_dek IS NOT OLD.wrapped_dek
        AND NEW.iv IS NOT OLD.iv AND NEW.ciphertext IS NOT OLD.ciphertext
        AND EXISTS (SELECT 1 FROM key_reseal_marks m
          WHERE m.place = 'nfc_tag_admin_keys' AND m.pk = NEW.tag_id AND m.ciphertext = NEW.ciphertext)));
END;

DROP TRIGGER nfc_tag_sun_update;
CREATE TRIGGER nfc_tag_sun_update BEFORE UPDATE ON nfc_tag_sun
BEGIN
  SELECT RAISE(ABORT, 'tag_sun_fixed') WHERE NEW.tag_id IS NOT OLD.tag_id
    OR (OLD.kek_version IS NULL AND NEW.kek_version IS NOT NULL)
    OR (OLD.kek_version IS NOT NULL AND NEW.kek_version IS NULL)
    OR ((NEW.iv IS NOT OLD.iv OR NEW.ciphertext IS NOT OLD.ciphertext
        OR NEW.kek_version IS NOT OLD.kek_version OR NEW.wrapped_dek IS NOT OLD.wrapped_dek)
      AND NOT (NEW.kek_version IS NOT NULL AND OLD.kek_version IS NOT NULL AND NEW.kek_version > OLD.kek_version
        AND NEW.wrapped_dek IS NOT OLD.wrapped_dek AND NEW.iv IS OLD.iv AND NEW.ciphertext IS OLD.ciphertext)
      AND NOT (NEW.kek_version IS NOT NULL AND OLD.kek_version IS NOT NULL AND NEW.kek_version >= OLD.kek_version AND NEW.keyset_id IS OLD.keyset_id
        AND NEW.iv IS NOT OLD.iv AND NEW.ciphertext IS NOT OLD.ciphertext AND NEW.wrapped_dek IS NOT OLD.wrapped_dek
        AND EXISTS (SELECT 1 FROM nfc_tag_keysets k
          WHERE k.id = NEW.keyset_id AND k.per_tag = 1 AND k.disabled_at IS NULL
          AND EXISTS (SELECT 1 FROM authority_grants g WHERE g.purpose = 'org_mode.nfc.keyset.rekey'
            AND g.org_id = k.org_id AND g.mode = k.mode)))
      AND NOT (NEW.kek_version IS NOT NULL AND OLD.kek_version IS NOT NULL AND NEW.kek_version >= OLD.kek_version
        AND NEW.keyset_id IS OLD.keyset_id AND NEW.key_version IS OLD.key_version
        AND NEW.ctr IS OLD.ctr AND NEW.ctr_at IS OLD.ctr_at
        AND NEW.iv IS NOT OLD.iv AND NEW.ciphertext IS NOT OLD.ciphertext AND NEW.wrapped_dek IS NOT OLD.wrapped_dek
        AND EXISTS (SELECT 1 FROM key_reseal_marks m
          WHERE m.place = 'nfc_tag_sun' AND m.pk = NEW.tag_id AND m.ciphertext = NEW.ciphertext)));
  SELECT RAISE(ABORT, 'tag_sun_move') WHERE NEW.keyset_id IS NOT OLD.keyset_id AND (
    OLD.kek_version IS NOT NULL OR NEW.ctr IS NOT OLD.ctr
    OR NOT EXISTS (
      SELECT 1 FROM nfc_tags t
        JOIN nfc_tag_keysets k ON k.org_id = t.org_id AND k.mode = t.mode
        JOIN nfc_tag_keys y ON y.keyset_id = k.id
      WHERE t.id = NEW.tag_id AND k.id = NEW.keyset_id AND k.disabled_at IS NULL AND k.per_tag = 0
        AND y.version = NEW.key_version AND y.state = 'active'));
  SELECT RAISE(ABORT, 'tag_sun_ctr') WHERE NEW.ctr < OLD.ctr;
  SELECT RAISE(ABORT, 'tag_sun_version') WHERE NEW.keyset_id IS OLD.keyset_id AND NEW.key_version < OLD.key_version;
  SELECT RAISE(ABORT, 'tag_key_state') WHERE NEW.key_version <> OLD.key_version AND NOT EXISTS (
    SELECT 1 FROM nfc_tag_keys y WHERE y.keyset_id = NEW.keyset_id AND y.version = NEW.key_version
      AND y.state <> 'retired');
END;

DROP TRIGGER nfc_tag_programs_update;
CREATE TRIGGER nfc_tag_programs_update BEFORE UPDATE ON nfc_tag_programs
BEGIN
  SELECT RAISE(ABORT, 'program_fixed') WHERE NEW.id IS NOT OLD.id OR NEW.org_id IS NOT OLD.org_id
    OR NEW.mode IS NOT OLD.mode OR NEW.keyset_id IS NOT OLD.keyset_id OR NEW.key_version IS NOT OLD.key_version
    OR NEW.tag_ref IS NOT OLD.tag_ref OR NEW.hint IS NOT OLD.hint OR NEW.actor_type IS NOT OLD.actor_type
    OR NEW.actor_key IS NOT OLD.actor_key OR NEW.scanner_id IS NOT OLD.scanner_id OR NEW.staff_id IS NOT OLD.staff_id
    OR NEW.api_key_id IS NOT OLD.api_key_id OR NEW.purpose IS NOT OLD.purpose OR NEW.idem_key IS NOT OLD.idem_key
    OR NEW.created_at IS NOT OLD.created_at;
  SELECT RAISE(ABORT, 'program_ended') WHERE OLD.state IN ('programmed', 'reset')
    AND NOT (OLD.kek_version IS NOT NULL AND NEW.kek_version >= OLD.kek_version
      AND NEW.iv IS NOT OLD.iv AND NEW.wrapped_dek IS NOT OLD.wrapped_dek AND NEW.ciphertext IS NOT OLD.ciphertext
      AND NEW.state IS OLD.state AND NEW.step IS OLD.step AND NEW.attempts IS OLD.attempts
      AND NEW.error_code IS OLD.error_code AND NEW.refusal IS OLD.refusal AND NEW.released_by IS OLD.released_by
      AND NEW.sess_kek_version IS OLD.sess_kek_version AND NEW.sess_iv IS OLD.sess_iv
      AND NEW.sess_wrapped_dek IS OLD.sess_wrapped_dek AND NEW.sess_ciphertext IS OLD.sess_ciphertext
      AND NEW.tag_id IS OLD.tag_id AND NEW.binding_id IS OLD.binding_id AND NEW.enrollment_id IS OLD.enrollment_id
      AND NEW.updated_at IS OLD.updated_at AND NEW.expires_at IS OLD.expires_at
      AND EXISTS (SELECT 1 FROM key_reseal_marks m
        WHERE m.place = 'nfc_tag_programs' AND m.pk = NEW.id AND m.ciphertext = NEW.ciphertext));
  SELECT RAISE(ABORT, 'program_state') WHERE NEW.state IS NOT OLD.state AND NOT (
    (OLD.state = 'started' AND NEW.state IN ('scripted', 'interrupted', 'failed', 'abandoned', 'reset'))
    OR (OLD.state = 'scripted' AND NEW.state IN ('started', 'programmed', 'interrupted', 'failed', 'abandoned', 'reset'))
    OR (OLD.state = 'interrupted' AND NEW.state IN ('started', 'failed', 'abandoned', 'reset'))
    OR (OLD.state = 'abandoned' AND NEW.state IN ('started', 'reset'))
    OR (OLD.state = 'failed' AND NEW.state IN ('abandoned', 'reset')));
  SELECT RAISE(ABORT, 'program_state') WHERE NEW.state = 'programmed' AND (OLD.step <> 'result' OR NEW.tag_id IS NULL
    OR NOT EXISTS (SELECT 1 FROM nfc_tags t WHERE t.id = NEW.tag_id AND t.org_id = NEW.org_id AND t.mode = NEW.mode
      AND t.tag_ref = NEW.tag_ref));
  SELECT RAISE(ABORT, 'program_state') WHERE NEW.state = 'reset' AND OLD.state <> 'reset' AND OLD.step <> 'result';
  SELECT RAISE(ABORT, 'program_fixed') WHERE OLD.released_by IS NOT NULL AND NEW.released_by IS NOT OLD.released_by;
  SELECT RAISE(ABORT, 'program_attempts') WHERE NEW.attempts < OLD.attempts OR NEW.attempts > OLD.attempts + 1;
  SELECT RAISE(ABORT, 'program_expiry') WHERE NEW.expires_at < OLD.expires_at;
  SELECT RAISE(ABORT, 'program_keys_fixed') WHERE
    (OLD.kek_version IS NULL AND NEW.kek_version IS NOT NULL AND NOT (OLD.state = 'started' AND NEW.state = 'scripted'))
    OR (OLD.kek_version IS NOT NULL AND NEW.kek_version IS NULL AND NEW.state NOT IN ('programmed', 'reset'))
    OR (OLD.kek_version IS NOT NULL AND NEW.kek_version IS NOT NULL
      AND (NEW.iv IS NOT OLD.iv OR NEW.ciphertext IS NOT OLD.ciphertext
        OR NEW.kek_version < OLD.kek_version OR (NEW.kek_version = OLD.kek_version AND NEW.wrapped_dek IS NOT OLD.wrapped_dek)
        OR (NEW.kek_version > OLD.kek_version AND NEW.wrapped_dek IS OLD.wrapped_dek))
      AND NOT (NEW.kek_version >= OLD.kek_version AND NEW.iv IS NOT OLD.iv
        AND NEW.wrapped_dek IS NOT OLD.wrapped_dek AND NEW.ciphertext IS NOT OLD.ciphertext
        AND NEW.state IS OLD.state AND NEW.sess_kek_version IS OLD.sess_kek_version
        AND NEW.sess_ciphertext IS OLD.sess_ciphertext
        AND EXISTS (SELECT 1 FROM key_reseal_marks m
          WHERE m.place = 'nfc_tag_programs' AND m.pk = NEW.id AND m.ciphertext = NEW.ciphertext)));
END;
