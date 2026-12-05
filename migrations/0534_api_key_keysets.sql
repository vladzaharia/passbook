-- The one keyset a station key (`nfc:program` without `nfc:keys`) programs on: written once, with the key (the
-- api_key_connections pattern); a new binding is a new key. A rotation copies it. It goes with its key or its keyset.
CREATE TABLE api_key_keysets (
  key_id TEXT PRIMARY KEY REFERENCES api_keys (id) ON DELETE CASCADE,
  keyset_id TEXT NOT NULL REFERENCES nfc_tag_keysets (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL
);
CREATE INDEX api_key_keysets_keyset ON api_key_keysets (keyset_id);

CREATE TRIGGER api_key_keysets_immutable BEFORE UPDATE ON api_key_keysets
BEGIN SELECT RAISE(ABORT, 'api key keyset is immutable'); END;

-- The key holds `nfc:program` and not `nfc:keys`, in the keyset's org and mode, and has not been used.
CREATE TRIGGER api_key_keysets_new_key_only BEFORE INSERT ON api_key_keysets
WHEN NOT EXISTS (SELECT 1 FROM api_keys k, nfc_tag_keysets s
    WHERE k.id = NEW.key_id AND s.id = NEW.keyset_id AND s.org_id = k.org_id AND s.mode = k.mode
      AND k.scopes LIKE '%"nfc:program"%' AND k.scopes NOT LIKE '%"nfc:keys"%'
      AND k.revoked_at IS NULL AND k.last_used_at IS NULL)
BEGIN SELECT RAISE(ABORT, 'a station key names one keyset of its org when minted'); END;
