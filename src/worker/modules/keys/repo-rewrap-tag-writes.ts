// The KEK re-wrap statements of nfc_tag_writes (0520), kept apart so repo-rewrap.ts stays under the size limit.

/** x1 and x2 are the org and mode: the AAD tag-write-seal.ts sealed the row under. */
export const TAG_WRITES_SELECT = `SELECT t.id AS pk, t.kek_version, t.wrapped_dek, t.org_id AS x1, t.mode AS x2, NULL AS x3, NULL AS x4
    FROM nfc_tag_writes t WHERE t.id > ? AND t.kek_version < ? ORDER BY t.id LIMIT ?`;

export const TAG_WRITES_UPDATE = `UPDATE nfc_tag_writes SET kek_version = ?, wrapped_dek = ?
       WHERE id = ? AND kek_version = ? AND wrapped_dek = ? RETURNING id`;
