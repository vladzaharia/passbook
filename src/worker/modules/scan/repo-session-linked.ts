import type { Mode } from '../../../shared/contracts/common.ts';
import { all } from '../../platform/db.ts';

/** Most Scanners one Operator names; more is a layout problem, not a feed. */
export const LINKED_SCANNER_LIMIT = 4;

/**
 * The live Scanner screens that share this Operator's scanning session. Empty unless the device is
 * itself an Operator, so only a desk ever gets a feed.
 */
export async function linkedScannersOf(
  db: D1Database,
  orgId: string,
  mode: Mode,
  scannerId: string,
): Promise<{ id: string; name: string }[]> {
  return all<{ id: string; name: string }>(
    db,
    `SELECT other.id AS id, other.name AS name
    FROM scanning_devices me
    JOIN scanning_devices peer ON peer.session_id=me.session_id AND peer.org_id=me.org_id
      AND peer.mode=me.mode AND peer.scanner_id<>me.scanner_id
    JOIN scanners other ON other.id=peer.scanner_id AND other.org_id=peer.org_id AND other.mode=peer.mode
    WHERE me.scanner_id=? AND me.org_id=? AND me.mode=? AND me.effective_surface='operator'
      AND peer.effective_surface='phone' AND other.device_role='scan' AND other.kind<>'display'
      AND other.revoked_at IS NULL
    ORDER BY other.created_at, other.id LIMIT ?`,
    [scannerId, orgId, mode, LINKED_SCANNER_LIMIT],
  );
}
