import { first } from '../../platform/db.ts';
import type { ScanActor } from '../scan/actor.ts';

export async function deskReceipt(
  db: D1Database,
  actor: ScanActor,
  operationKey: string,
  actorDigest: string,
) {
  const params = [
    actor.orgId,
    actor.mode,
    actor.scanner?.id,
    actor.scanningSession?.id,
    actor.staff?.id,
    actorDigest,
    operationKey,
  ] as const;
  const event = await first<{ state: 'cancelled'; revision: number }>(
    db,
    `SELECT 'cancelled' AS state,case_revision AS revision FROM profile_desk_events
    WHERE org_id=? AND mode=? AND scanner_id=? AND session_id=? AND staff_id=? AND actor_digest=? AND operation_key=? AND action='cancel'`,
    params,
  );
  if (event) return event;
  return first<{ state: 'open' | 'resolved' | 'cancelled'; revision: number }>(
    db,
    `SELECT state,revision FROM profile_desk_cases
    WHERE org_id=? AND mode=? AND scanner_id=? AND session_id=? AND staff_id=? AND actor_digest=? AND operation_key=?`,
    params,
  );
}
