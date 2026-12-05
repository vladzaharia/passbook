// The KEK re-wrap reads of the NFC tag places, kept apart so repo-rewrap.ts stays under the size limit. The
// compare-and-set writes stay in repo-rewrap.ts, the file the raw-write check lists.

export const NFC_SELECT = {
  nfc_tag_keys: `SELECT t.id AS pk, t.kek_version, t.wrapped_dek, k.org_id AS x1, k.mode AS x2, t.keyset_id AS x3, t.version AS x4
    FROM nfc_tag_keys t JOIN nfc_tag_keysets k ON k.id = t.keyset_id
    WHERE t.id > ? AND t.kek_version < ? ORDER BY t.id LIMIT ?`,
  nfc_tag_sun: `SELECT t.tag_id AS pk, t.kek_version, t.wrapped_dek, k.org_id AS x1, k.mode AS x2, t.keyset_id AS x3, NULL AS x4
    FROM nfc_tag_sun t JOIN nfc_tag_keysets k ON k.id = t.keyset_id
    WHERE t.tag_id > ? AND t.kek_version < ? ORDER BY t.tag_id LIMIT ?`,
  nfc_tag_programs: `SELECT t.id AS pk, t.kek_version, t.wrapped_dek, t.org_id AS x1, t.mode AS x2, t.keyset_id AS x3, NULL AS x4
    FROM nfc_tag_programs t WHERE t.id > ? AND t.kek_version < ? ORDER BY t.id LIMIT ?`,
  /** x1 and x2 are the org and mode: the AAD tag-write-seal.ts sealed the row under. */
  nfc_tag_writes: `SELECT t.id AS pk, t.kek_version, t.wrapped_dek, t.org_id AS x1, t.mode AS x2, NULL AS x3, NULL AS x4
    FROM nfc_tag_writes t WHERE t.id > ? AND t.kek_version < ? ORDER BY t.id LIMIT ?`,
  nfc_tag_admin_keys: `SELECT t.tag_id AS pk, t.kek_version, t.wrapped_dek, k.org_id AS x1, k.mode AS x2, t.keyset_id AS x3, NULL AS x4
    FROM nfc_tag_admin_keys t JOIN nfc_tag_keysets k ON k.id = t.keyset_id
    WHERE t.tag_id > ? AND t.kek_version < ? ORDER BY t.tag_id LIMIT ?`,
};
