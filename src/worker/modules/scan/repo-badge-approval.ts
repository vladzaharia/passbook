import { type GrantCond, tenantSql } from '../../platform/authority-cond.ts';
import { type GrantPart, writePart } from '../../platform/authority-include.ts';
import type { BadgeChallengeRow } from './repo-badge-challenges.ts';

/**
 * What keeps a kiosk approval grant spendable: this kiosk's override challenge, unused, unexpired,
 * for the same person and request, the person's epoch unmoved, the refusal not yet admitted, and
 * no newer done scan on the kiosk. `now` is the first param; the rest follow the SQL.
 */
const liveWhere = (
  t: string,
) => `${t}.id = ? AND ${t}.org_id = {org} AND ${t}.scanner_id = ? AND ${t}.purpose = 'override'
  AND ${t}.consumed_at IS NULL AND ${t}.expires_at > ?
  AND ${t}.staff_id IS ? AND ${t}.request_hash IS ?
  AND (${t}.staff_auth_epoch IS NULL
       OR ${t}.staff_auth_epoch = (SELECT s.auth_epoch FROM scan_staff s
         WHERE s.id = ${t}.staff_id AND s.org_id = {org}))
  AND NOT EXISTS (SELECT 1 FROM scans o WHERE o.org_id = {org} AND o.override_of = ? AND o.outcome = 'ok')
  AND NOT EXISTS (SELECT 1 FROM scans x WHERE x.org_id = {org} AND x.mode = {mode}
    AND x.actor_key = ? AND x.state = 'done'
    AND (x.at > ? OR (x.at = ? AND x.id > ?)))`;

const liveParams = (
  row: BadgeChallengeRow,
  refusal: { id: string; at: number },
  now: number,
): (string | number | null)[] => [
  row.id,
  row.scannerId,
  now,
  row.staffId,
  row.requestHash,
  refusal.id,
  `s:${row.scannerId}`,
  refusal.at,
  refusal.at,
  refusal.id,
];

/** The grant is still live: the spend's conditions without its write, read before the gate moves. */
export const approvalGrantLive = (
  row: BadgeChallengeRow,
  refusal: { id: string; at: number },
  now: number,
): GrantCond =>
  tenantSql(
    `EXISTS (SELECT 1 FROM scan_badge_challenges c WHERE ${liveWhere('c')})`,
    liveParams(row, refusal, now),
  );

/** Spends the grant only while it is live and `scanId` holds the gate; `consumed_at` is the clock and the gate names the scan. */
export const spendApprovalGrantPart = (
  row: BadgeChallengeRow,
  refusal: { id: string; at: number },
  now: number,
  scanId: string,
): GrantPart =>
  writePart(
    `UPDATE scan_badge_challenges SET consumed_at = ?
     WHERE ${liveWhere('scan_badge_challenges')}
       AND EXISTS (SELECT 1 FROM scan_gates w WHERE w.org_id = {org} AND w.last_scan_id = ?)
       AND {grant}`,
    [now, ...liveParams(row, refusal, now), scanId],
  );

/** This grant was spent in the commit that `scanId` won the gate in. */
export const approvalGrantSpent = (
  row: BadgeChallengeRow,
  now: number,
  scanId: string,
): GrantCond =>
  tenantSql(
    `EXISTS (SELECT 1 FROM scan_badge_challenges c WHERE c.id = ? AND c.org_id = {org} AND c.consumed_at = ?
       AND EXISTS (SELECT 1 FROM scan_gates w WHERE w.org_id = {org} AND w.last_scan_id = ?))`,
    [row.id, now, scanId],
  );
