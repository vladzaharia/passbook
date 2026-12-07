// Read side of cron keys.rewrap for the envelope places of a pass: the same row shape as ENVELOPE_SELECT in
// repo-rewrap.ts, in their own file for its size limit.

export const PASS_SEALS_SELECT = {
  pass_credential_transfer_payloads: `SELECT t.transfer_id AS pk, t.kek_version, t.wrapped_dek,
      (SELECT x.org_id FROM pass_credential_transfers x WHERE x.id = t.transfer_id) AS x1,
      (SELECT x.mode FROM pass_credential_transfers x WHERE x.id = t.transfer_id) AS x2, NULL AS x3, NULL AS x4
    FROM pass_credential_transfer_payloads t WHERE t.transfer_id > ? AND t.kek_version < ? ORDER BY t.transfer_id LIMIT ?`,
  pass_token_seals: `SELECT t.pass_id AS pk, t.kek_version, t.wrapped_dek, t.org_id AS x1, NULL AS x2, NULL AS x3, NULL AS x4
    FROM pass_token_seals t WHERE t.pass_id > ? AND t.kek_version < ? ORDER BY t.pass_id LIMIT ?`,
  pass_rolling: `SELECT t.pass_id AS pk, t.kek_version, t.wrapped_dek, t.org_id AS x1, NULL AS x2, NULL AS x3, NULL AS x4
    FROM pass_rolling t WHERE t.pass_id > ? AND t.kek_version < ? ORDER BY t.pass_id LIMIT ?`,
  pass_scan_code_seals: `SELECT t.pass_id AS pk, t.kek_version, t.wrapped_dek, t.org_id AS x1, NULL AS x2, NULL AS x3, NULL AS x4
    FROM pass_scan_code_seals t WHERE t.pass_id > ? AND t.kek_version < ? ORDER BY t.pass_id LIMIT ?`,
  pass_guest_code_seals: `SELECT t.pass_id AS pk, t.kek_version, t.wrapped_dek, t.org_id AS x1, NULL AS x2, NULL AS x3, NULL AS x4
    FROM pass_guest_code_seals t WHERE t.pass_id > ? AND t.kek_version < ? ORDER BY t.pass_id LIMIT ?`,
  pass_auth_seals: `SELECT t.pass_id AS pk, t.kek_version, t.wrapped_dek, t.org_id AS x1, NULL AS x2, NULL AS x3, NULL AS x4
    FROM pass_auth_seals t WHERE t.pass_id > ? AND t.kek_version < ? ORDER BY t.pass_id LIMIT ?`,
};
