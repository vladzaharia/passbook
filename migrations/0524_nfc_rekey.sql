-- Rekey a keyed NTAG 424 through the scanner relay (NX9d). A rekey row (purpose 'rekey') is a program row for a tag
-- the org already has: it authenticates under the tag's stored K0, so its transcript is opaque to the relay. Its
-- end swaps the tag's sealed keys in place. Three triggers are replaced; nothing here changes a row.
-- Deterministic: no time and no random in this file.

-- How many times the tag has been rekeyed. The tag's key-version byte per slot alternates with it (keyVersion,
-- then keyVersion ^ 0x80, ...), so a torn rekey can tell a slot that holds the old key from one that holds the new.
ALTER TABLE nfc_tag_admin_keys ADD COLUMN rekey_gen INTEGER NOT NULL DEFAULT 0 CHECK (rekey_gen >= 0);

-- Insert: as 0210 for a blank row. A rekey row is for a tag the org already has with admin keys under the same
-- per-tag keyset (programmable or not: it enrols nothing new), on a key version still active.
DROP TRIGGER nfc_tag_programs_insert;
CREATE TRIGGER nfc_tag_programs_insert BEFORE INSERT ON nfc_tag_programs
BEGIN
  SELECT RAISE(ABORT, 'program_state') WHERE NEW.state <> 'started' OR NEW.step <> 'auth' OR NEW.attempts <> 1
    OR NEW.kek_version IS NOT NULL OR NEW.tag_id IS NOT NULL OR NEW.error_code IS NOT NULL;
  SELECT RAISE(ABORT, 'program_keyset') WHERE NOT EXISTS (
    SELECT 1 FROM nfc_tag_keysets k WHERE k.id = NEW.keyset_id AND k.org_id = NEW.org_id AND k.mode = NEW.mode
      AND k.per_tag = 1 AND (k.programmable = 1 OR NEW.purpose = 'rekey') AND k.disabled_at IS NULL)
    OR NOT EXISTS (SELECT 1 FROM nfc_tag_keys y WHERE y.keyset_id = NEW.keyset_id AND y.version = NEW.key_version
      AND y.state = 'active');
  SELECT RAISE(ABORT, 'program_known') WHERE NEW.purpose <> 'rekey' AND EXISTS (
    SELECT 1 FROM nfc_tags t WHERE t.org_id = NEW.org_id AND t.mode = NEW.mode AND t.tag_ref = NEW.tag_ref);
  SELECT RAISE(ABORT, 'program_unknown') WHERE NEW.purpose = 'rekey' AND NOT EXISTS (
    SELECT 1 FROM nfc_tags t
      JOIN nfc_tag_sun s ON s.tag_id = t.id
      JOIN nfc_tag_admin_keys a ON a.tag_id = t.id
    WHERE t.org_id = NEW.org_id AND t.mode = NEW.mode AND t.tag_ref = NEW.tag_ref
      AND s.keyset_id = NEW.keyset_id AND s.kek_version IS NOT NULL AND a.keyset_id = NEW.keyset_id);
END;

-- Recreated so it is again the newest insert trigger and fires before the checks above (0156, 0210).
DROP TRIGGER nfc_tag_programs_developer_no_live;
CREATE TRIGGER nfc_tag_programs_developer_no_live BEFORE INSERT ON nfc_tag_programs
WHEN NEW.mode = 'live' AND EXISTS (SELECT 1 FROM orgs o WHERE o.id = NEW.org_id AND o.kind = 'developer')
BEGIN SELECT RAISE(ABORT, 'a developer org holds no Live data'); END;

-- Side row: the tag's own file key (K2) is replaced only by a rekey row of that tag in its result step, as
-- 0351 and 0196 otherwise, and moves to the row's key version. The swap is stamped (ctr_at) inside the row's
-- life, so an expired row admits nothing; the admin keys' swap follows the side row's stamp. The keyset's
-- own-key replace (import) never touches a tag that has admin keys: its stored key is what the tag holds.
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
            AND g.org_id = k.org_id AND g.mode = k.mode)
          AND NOT EXISTS (SELECT 1 FROM nfc_tag_admin_keys a WHERE a.tag_id = NEW.tag_id)))
      AND NOT (NEW.kek_version IS NOT NULL AND OLD.kek_version IS NOT NULL AND NEW.kek_version >= OLD.kek_version
        AND NEW.keyset_id IS OLD.keyset_id AND NEW.key_version IS OLD.key_version
        AND NEW.ctr IS OLD.ctr AND NEW.ctr_at IS OLD.ctr_at
        AND NEW.iv IS NOT OLD.iv AND NEW.ciphertext IS NOT OLD.ciphertext AND NEW.wrapped_dek IS NOT OLD.wrapped_dek
        AND EXISTS (SELECT 1 FROM key_reseal_marks m
          WHERE m.place = 'nfc_tag_sun' AND m.pk = NEW.tag_id AND m.ciphertext = NEW.ciphertext))
      AND NOT (NEW.kek_version IS NOT NULL AND OLD.kek_version IS NOT NULL AND NEW.kek_version >= OLD.kek_version
        AND NEW.keyset_id IS OLD.keyset_id
        AND NEW.iv IS NOT OLD.iv AND NEW.ciphertext IS NOT OLD.ciphertext AND NEW.wrapped_dek IS NOT OLD.wrapped_dek
        AND EXISTS (SELECT 1 FROM nfc_tag_programs p JOIN nfc_tags t ON t.id = NEW.tag_id
          WHERE p.purpose = 'rekey' AND p.state = 'scripted' AND p.step = 'result'
            AND p.org_id = t.org_id AND p.mode = t.mode AND p.tag_ref = t.tag_ref
            AND p.keyset_id = NEW.keyset_id AND p.key_version = NEW.key_version
            AND NEW.ctr_at >= p.created_at AND NEW.ctr_at <= p.expires_at)));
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

-- Admin keys: as 0351, and the same rekey row replaces them: a new envelope, the row's key version and one more
-- generation, in one statement.
DROP TRIGGER nfc_tag_admin_keys_update;
CREATE TRIGGER nfc_tag_admin_keys_update BEFORE UPDATE ON nfc_tag_admin_keys
BEGIN
  SELECT RAISE(ABORT, 'admin_keys_fixed') WHERE NEW.tag_id IS NOT OLD.tag_id OR NEW.keyset_id IS NOT OLD.keyset_id
    OR NEW.created_at IS NOT OLD.created_at
    OR ((NEW.key_version IS NOT OLD.key_version OR NEW.rekey_gen IS NOT OLD.rekey_gen
        OR NEW.iv IS NOT OLD.iv OR NEW.ciphertext IS NOT OLD.ciphertext
        OR NEW.kek_version IS NOT OLD.kek_version OR NEW.wrapped_dek IS NOT OLD.wrapped_dek)
      AND NOT (NEW.key_version IS OLD.key_version AND NEW.rekey_gen IS OLD.rekey_gen
        AND NEW.kek_version > OLD.kek_version AND NEW.wrapped_dek IS NOT OLD.wrapped_dek
        AND NEW.iv IS OLD.iv AND NEW.ciphertext IS OLD.ciphertext)
      AND NOT (NEW.key_version IS OLD.key_version AND NEW.rekey_gen IS OLD.rekey_gen
        AND NEW.kek_version >= OLD.kek_version AND NEW.wrapped_dek IS NOT OLD.wrapped_dek
        AND NEW.iv IS NOT OLD.iv AND NEW.ciphertext IS NOT OLD.ciphertext
        AND EXISTS (SELECT 1 FROM key_reseal_marks m
          WHERE m.place = 'nfc_tag_admin_keys' AND m.pk = NEW.tag_id AND m.ciphertext = NEW.ciphertext))
      AND NOT (NEW.rekey_gen = OLD.rekey_gen + 1
        AND NEW.kek_version >= OLD.kek_version AND NEW.wrapped_dek IS NOT OLD.wrapped_dek
        AND NEW.iv IS NOT OLD.iv AND NEW.ciphertext IS NOT OLD.ciphertext
        AND EXISTS (SELECT 1 FROM nfc_tag_programs p JOIN nfc_tags t ON t.id = NEW.tag_id
          JOIN nfc_tag_sun s ON s.tag_id = t.id
          WHERE p.purpose = 'rekey' AND p.state = 'scripted' AND p.step = 'result'
            AND p.org_id = t.org_id AND p.mode = t.mode AND p.tag_ref = t.tag_ref
            AND p.keyset_id = NEW.keyset_id AND p.key_version = NEW.key_version
            AND s.ctr_at >= p.created_at AND s.ctr_at <= p.expires_at)));
END;
