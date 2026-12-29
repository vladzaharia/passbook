/**
 * Join a signed issue (i) to the current approved snapshot (catalog) of its own trust epoch.
 * record-catalog.check preserves every signed catalog version and the full denial history
 * across approvals. A refreshed snapshot can authorize existing stock. A pending write
 * must additionally pin the original snapshot through the commit.
 */
export function approvedRecordPolicy(scope: 'issue' | 'grant') {
  const org = scope === 'grant' ? '{org}' : 'i.org_id';
  const mode = scope === 'grant' ? '{mode}' : 'i.mode';
  return `
  JOIN tag_record_catalogs origin_catalog ON origin_catalog.id=i.catalog_id
    AND origin_catalog.org_id=${org} AND origin_catalog.mode=${mode}
    AND origin_catalog.approved_at IS NOT NULL
  JOIN tag_record_catalogs catalog ON catalog.trust_id=origin_catalog.trust_id
    AND catalog.org_id=${org} AND catalog.mode=${mode} AND catalog.approved_at IS NOT NULL
    AND catalog.issued_at>=origin_catalog.issued_at
    AND NOT EXISTS (SELECT 1 FROM tag_record_catalogs newer
      WHERE newer.trust_id=catalog.trust_id AND newer.approved_at IS NOT NULL
        AND newer.org_id=${org} AND newer.mode=${mode}
        AND newer.issued_at>catalog.issued_at)`;
}
