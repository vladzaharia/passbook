import type { Mode } from '../../../shared/contracts/common.ts';
import { first } from '../../platform/db.ts';

/** The kiosk's own scan the badge read approves: found by the key the kiosk named it with. */
export async function scanIdOfKey(
  db: D1Database,
  orgId: string,
  mode: Mode,
  scannerId: string,
  key: string,
): Promise<string | null> {
  const row = await first<{ id: string }>(
    db,
    `SELECT id FROM scans WHERE org_id = ? AND mode = ? AND actor_key = ? AND idempotency_key = ?`,
    [orgId, mode, `s:${scannerId}`, key],
  );
  return row?.id ?? null;
}

/** The name of the template a pass was issued from: the only pass fact besides the guest's name an approval shows. */
export async function passTypeName(
  db: D1Database,
  orgId: string,
  passId: string,
): Promise<string | null> {
  const row = await first<{ name: string }>(
    db,
    `SELECT t.name AS name FROM passes p JOIN templates t ON t.id = p.template_id
     WHERE p.id = ? AND p.org_id = ?`,
    [passId, orgId],
  );
  return row?.name ?? null;
}

/** When the pass last checked in before `before`; no reader of a guest path calls it. */
export async function earlierCheckInAt(
  db: D1Database,
  orgId: string,
  mode: Mode,
  passId: string,
  before: number,
): Promise<number | null> {
  const row = await first<{ at: number }>(
    db,
    `SELECT at FROM scans WHERE org_id = ? AND mode = ? AND pass_id = ? AND outcome = 'ok'
       AND state = 'done' AND undone_at IS NULL AND at < ? ORDER BY at DESC LIMIT 1`,
    [orgId, mode, passId, before],
  );
  return row?.at ?? null;
}
