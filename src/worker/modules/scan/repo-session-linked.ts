import type { Mode } from '../../../shared/contracts/common.ts';
import type { LinkedLastScan } from '../../../shared/contracts/scan-session-linked.ts';
import { all, first } from '../../platform/db.ts';
import { ONLINE_MS } from './dto-console.ts';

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
  now: number,
): Promise<{ id: string; name: string; online: boolean; lastScan?: LinkedLastScan }[]> {
  const peers = await all<{ id: string; name: string; last_seen_at: number | null }>(
    db,
    `SELECT other.id AS id, other.name AS name, other.last_seen_at AS last_seen_at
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
  return Promise.all(
    peers.map(async (peer) => {
      const lastScan = await lastScanOf(db, orgId, mode, peer.id);
      return {
        id: peer.id,
        name: peer.name,
        online: peer.last_seen_at !== null && now - peer.last_seen_at <= ONLINE_MS,
        ...(lastScan ? { lastScan } : {}),
      };
    }),
  );
}

/** The newest finished scan of one Scanner, by `scans_scanner`; not bounded by any feed page. */
async function lastScanOf(
  db: D1Database,
  orgId: string,
  mode: Mode,
  scannerId: string,
): Promise<LinkedLastScan | null> {
  const row = await first<{
    outcome: 'ok' | 'heads_up' | 'refused';
    direction: 'in' | 'out' | null;
    reason: LinkedLastScan['reason'];
    undone_at: number | null;
    at: number;
  }>(
    db,
    `SELECT outcome, direction, reason, undone_at, at FROM scans
    WHERE scanner_id=? AND org_id=? AND mode=? AND state='done' AND outcome IS NOT NULL
    ORDER BY at DESC LIMIT 1`,
    [scannerId, orgId, mode],
  );
  if (!row) return null;
  const verdict =
    row.undone_at !== null
      ? 'undone'
      : row.outcome === 'ok'
        ? row.direction === 'out'
          ? 'out'
          : 'ok'
        : row.outcome;
  return { verdict, reason: row.reason, at: row.at };
}
