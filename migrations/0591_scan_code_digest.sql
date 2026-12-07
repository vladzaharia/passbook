-- The scan code column holds a digest: 64 lower-case hex characters, or NULL before a code is minted.
-- A row that still holds a 26-character code moves to its digest through the conversion job, which leaves
-- the credential's version and generation alone, or through the finish of a pending credential transfer.
-- An update that leaves the column as it is passes every trigger here, so an unconverted row stays writable.

CREATE TRIGGER passes_scan_code_is_digest_insert BEFORE INSERT ON passes
WHEN NEW.scan_code IS NOT NULL AND (length(NEW.scan_code) != 64 OR NEW.scan_code GLOB '*[^0-9a-f]*')
BEGIN SELECT RAISE(ABORT, 'scan_code must be a digest'); END;

CREATE TRIGGER passes_scan_code_is_digest_update BEFORE UPDATE OF scan_code ON passes
WHEN NEW.scan_code IS NOT NULL AND NEW.scan_code IS NOT OLD.scan_code AND (length(NEW.scan_code) != 64 OR NEW.scan_code GLOB '*[^0-9a-f]*')
BEGIN SELECT RAISE(ABORT, 'scan_code must be a digest'); END;

CREATE TRIGGER pass_scan_code_legacy_move BEFORE UPDATE OF scan_code ON passes
WHEN length(OLD.scan_code) = 26 AND NEW.scan_code IS NOT OLD.scan_code
  AND NOT (COALESCE(length(NEW.scan_code), 0) = 64
    AND (EXISTS (SELECT 1 FROM pass_credential_transfers t WHERE t.pass_id = OLD.id AND t.state = 'pending')
      OR (NEW.version IS OLD.version AND NEW.credential_generation IS OLD.credential_generation)))
BEGIN SELECT RAISE(ABORT, 'legacy scan code moves only to its digest'); END;

DROP TRIGGER pass_credential_transfer_required;
CREATE TRIGGER pass_credential_transfer_required
BEFORE UPDATE OF holder_email, owner_user_id, serial, auth_token, scan_code, identity_id, org_id, mode ON passes
WHEN NOT EXISTS (SELECT 1 FROM pass_credential_transfers t WHERE t.pass_id = OLD.id AND t.state = 'pending')
  AND (NEW.holder_email IS NOT OLD.holder_email
    OR (NEW.owner_user_id IS NOT OLD.owner_user_id
      AND NOT (OLD.owner_user_id IS NULL AND NEW.owner_user_id IS NOT NULL
        AND NEW.deleted_at IS NULL AND NEW.test_data_quarantined = 0
        AND EXISTS (SELECT 1 FROM users u JOIN user_emails e ON e.user_id = u.id
          WHERE u.id = NEW.owner_user_id AND u.status = 'active' AND e.email = NEW.holder_email)
        AND NOT EXISTS (SELECT 1 FROM pass_attach_blocks b WHERE b.pass_id = OLD.id AND b.user_id = NEW.owner_user_id))
      AND NOT (OLD.owner_user_id IS NOT NULL AND NEW.owner_user_id IS NULL
        AND EXISTS (SELECT 1 FROM pass_attach_blocks b WHERE b.pass_id = OLD.id AND b.user_id = OLD.owner_user_id)))
    OR NEW.serial IS NOT OLD.serial
    OR (NEW.auth_token IS NOT OLD.auth_token
      AND NOT ((EXISTS (SELECT 1 FROM token_remac_marks m WHERE m.pass_id = OLD.id AND m.kind = 'auth' AND m.mac = NEW.auth_token))
        AND NEW.credential_generation IS OLD.credential_generation))
    OR NEW.identity_id IS NOT OLD.identity_id OR NEW.org_id IS NOT OLD.org_id OR NEW.mode IS NOT OLD.mode
    OR (length(OLD.scan_code) = 64 AND NEW.scan_code IS NOT OLD.scan_code AND (NEW.scan_code IS NULL OR NOT EXISTS (SELECT 1 FROM scan_code_rotations r WHERE r.pass_id = OLD.id
      AND r.new_version = NEW.version AND NEW.version = OLD.version + 1))))
BEGIN SELECT RAISE(ABORT, 'credential transfer required'); END;
