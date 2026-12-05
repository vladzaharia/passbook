-- Offline queue seal (D13-04): one server-held P-256 key per paired device. The public half rides the session;
-- the door seals queued and unsure codes to it, and only the server can open them. The private JWK is an AES-GCM
-- envelope (iv, wrapped_dek, ciphertext), never plaintext. Revoking the device deletes the key, so every
-- ciphertext it queued is dead. Adds only.
CREATE TABLE scan_offline_seal_keys (
  scanner_id TEXT PRIMARY KEY REFERENCES scanners (id) ON DELETE CASCADE,
  org_id TEXT NOT NULL REFERENCES orgs (id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('live', 'test')),
  kid TEXT NOT NULL,
  kek_version INTEGER NOT NULL CHECK (kek_version > 0),
  iv BLOB NOT NULL,
  wrapped_dek BLOB NOT NULL,
  ciphertext BLOB NOT NULL,
  spki TEXT NOT NULL,
  created_at INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX scan_offline_seal_keys_org ON scan_offline_seal_keys (org_id, mode);

-- The scanner belongs to the org and mode the row names.
CREATE TRIGGER scan_offline_seal_keys_insert BEFORE INSERT ON scan_offline_seal_keys
WHEN NOT EXISTS (SELECT 1 FROM scanners WHERE id = NEW.scanner_id AND org_id = NEW.org_id AND mode = NEW.mode)
BEGIN SELECT RAISE(ABORT, 'seal_key_scanner_org'); END;
-- A developer org holds no Live data.
CREATE TRIGGER scan_offline_seal_keys_developer_no_live BEFORE INSERT ON scan_offline_seal_keys
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;
CREATE TRIGGER scan_offline_seal_keys_fixed BEFORE UPDATE OF scanner_id, org_id, mode, kid, spki, created_at ON scan_offline_seal_keys
WHEN NEW.scanner_id IS NOT OLD.scanner_id OR NEW.org_id IS NOT OLD.org_id OR NEW.mode IS NOT OLD.mode
  OR NEW.kid IS NOT OLD.kid OR NEW.spki IS NOT OLD.spki OR NEW.created_at IS NOT OLD.created_at
BEGIN SELECT RAISE(ABORT, 'scan_offline_seal_keys identity is immutable'); END;
-- A revoke, in whichever statement makes it, ends the key in the same batch.
CREATE TRIGGER scan_offline_seal_keys_revoke AFTER UPDATE OF revoked_at ON scanners
WHEN NEW.revoked_at IS NOT NULL
BEGIN DELETE FROM scan_offline_seal_keys WHERE scanner_id = NEW.id; END;
