import type { AssetEntry } from '../../../passkit/types.ts';
import { all } from '../../platform/db.ts';
import type { AssetDigest } from '../templates/release-content.ts';

export interface ScreenArtCandidate {
  assets: AssetEntry[];
  hashes: AssetDigest[];
}

/**
 * The org's active template versions that hold an asset with this sha256. The org is part of the
 * statement: a sha of another org's file matches no row. Baked templates have no org and never match.
 */
export async function screenArtCandidates(
  db: D1Database,
  orgId: string,
  sha: string,
): Promise<ScreenArtCandidate[]> {
  const rows = await all<{ assets: string; hashes: string }>(
    db,
    `SELECT v.assets AS assets, h.asset_hashes AS hashes
       FROM templates t
       JOIN template_versions v ON v.template_id = t.id AND v.version = t.active_version
       JOIN template_version_hashes h ON h.template_id = v.template_id AND h.version = v.version
      WHERE t.org_id = ? AND t.status = 'active'
        AND EXISTS (SELECT 1 FROM json_each(h.asset_hashes) j WHERE json_extract(j.value, '$.sha256') = ?)
      LIMIT 4`,
    [orgId, sha],
  );
  return rows.map((row) => ({
    assets: JSON.parse(row.assets) as AssetEntry[],
    hashes: JSON.parse(row.hashes) as AssetDigest[],
  }));
}
