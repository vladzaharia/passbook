import type { Mode } from '../../../shared/contracts/common.ts';
import type { LinkedLastScan } from '../../../shared/contracts/scan-session-linked.ts';
import { stmt } from '../../platform/db.ts';
import { ONLINE_MS } from './dto-console.ts';

/** Most Scanners one Operator names; more is a layout problem, not a feed. */
export const LINKED_SCANNER_LIMIT = 4;

type LinkedRow = { id: string; name: string; last_seen_at: number | null; last: string | null };

/**
 * The live Scanner screens that share this Operator's scanning session, each with its newest
 * finished scan (by `scans`, not bounded by any feed page), as one statement so it rides the
 * session batch. Empty unless the device is itself an Operator.
 */
export const linkedScannersStmt = (db: D1Database, orgId: string, mode: Mode, scannerId: string) =>
  stmt(
    db,
    `SELECT other.id AS id, other.name AS name, other.last_seen_at AS last_seen_at,
      (SELECT json_object('outcome', s.outcome, 'direction', s.direction, 'reason', s.reason,
          'undone_at', s.undone_at, 'at', s.at)
        FROM scans s
        WHERE s.scanner_id=other.id AND s.org_id=other.org_id AND s.mode=other.mode
          AND s.state='done' AND s.outcome IS NOT NULL
        ORDER BY s.at DESC LIMIT 1) AS last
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

export function linkedScannersOf(
  rows: readonly unknown[],
  now: number,
): { id: string; name: string; online: boolean; lastScan?: LinkedLastScan }[] {
  return (rows as LinkedRow[]).map((peer) => {
    const lastScan = lastScanOf(peer.last);
    return {
      id: peer.id,
      name: peer.name,
      online: peer.last_seen_at !== null && now - peer.last_seen_at <= ONLINE_MS,
      ...(lastScan ? { lastScan } : {}),
    };
  });
}

function lastScanOf(json: string | null): LinkedLastScan | null {
  if (!json) return null;
  const row = JSON.parse(json) as {
    outcome: 'ok' | 'heads_up' | 'refused';
    direction: 'in' | 'out' | null;
    reason: LinkedLastScan['reason'];
    undone_at: number | null;
    at: number;
  };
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
