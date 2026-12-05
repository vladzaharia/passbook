import { all, batch, chunk, placeholders, run, stmt } from '../../platform/db.ts';
import { ORG_SERVES_SQL } from '../orgs/repo.ts';

export interface DueRolling {
  passId: string;
  orgId: string;
  identityId: string;
  mode: string;
  templateId: string;
  credentialGeneration: number;
  /** The schedule as read; `advanceApple` writes only while it still holds. */
  nextPushAt: number;
}

/** Apple-channel refreshes due now, oldest first, for passes a wallet may still hold and an org that serves. */
export async function dueApple(db: D1Database, now: number, limit: number): Promise<DueRolling[]> {
  const rows = await all<{
    pass_id: string;
    org_id: string;
    identity_id: string;
    mode: string;
    template_id: string;
    credential_generation: number;
    next_push_at: number;
  }>(
    db,
    `SELECT s.pass_id, p.org_id, p.identity_id, p.mode, p.template_id, p.credential_generation, s.next_push_at
     FROM pass_rolling_state s JOIN passes p ON p.id = s.pass_id
     JOIN orgs o ON o.id = p.org_id AND ${ORG_SERVES_SQL}
     WHERE s.channel = 'A' AND s.next_push_at <= ? AND p.status = 'active'
       AND p.deleted_at IS NULL AND p.removed_at IS NULL AND p.test_data_quarantined = 0
     ORDER BY s.next_push_at, s.pass_id LIMIT ?`,
    [now, limit],
  );
  return rows.map((r) => ({
    passId: r.pass_id,
    orgId: r.org_id,
    identityId: r.identity_id,
    mode: r.mode,
    templateId: r.template_id,
    credentialGeneration: r.credential_generation,
    nextPushAt: r.next_push_at,
  }));
}

/** Devices (per pass) that failed this many pushes in a row and wait for their next fetch. */
export async function stoppedDevices(
  db: D1Database,
  passIds: readonly string[],
  failures: number,
): Promise<Map<string, Set<string>>> {
  const stopped = new Map<string, Set<string>>();
  for (const part of chunk([...passIds], 90)) {
    const rows = await all<{ pass_id: string; device_id: string }>(
      db,
      `SELECT pass_id, device_id FROM registrations
       WHERE push_failures >= ? AND pass_id IN (${placeholders(part.length)})`,
      [failures, ...part],
    );
    for (const r of rows) {
      const set = stopped.get(r.pass_id) ?? new Set<string>();
      set.add(r.device_id);
      stopped.set(r.pass_id, set);
    }
  }
  return stopped;
}

/**
 * Records the step pushed and when the next one is due, only while the schedule is still the one read
 * (`observed`): a rotate that set it to 0 meanwhile keeps its immediate push.
 */
export async function advanceApple(
  db: D1Database,
  passId: string,
  observed: number,
  step: number,
  nextAt: number,
): Promise<void> {
  await run(
    db,
    `UPDATE pass_rolling_state SET last_step = ?, next_push_at = ?
     WHERE pass_id = ? AND channel = 'A' AND next_push_at = ?`,
    [step, nextAt, passId, observed],
  );
}

/** One more failed push on each device's registration of the pass. */
export async function countFailures(
  db: D1Database,
  passId: string,
  deviceIds: readonly string[],
): Promise<void> {
  if (deviceIds.length === 0) return;
  await batch(
    db,
    chunk([...deviceIds], 90).map((part) =>
      stmt(
        db,
        `UPDATE registrations SET push_failures = push_failures + 1
         WHERE pass_id = ? AND device_id IN (${placeholders(part.length)})`,
        [passId, ...part],
      ),
    ),
  );
}

/** A device APNs says is gone: its registration of the pass goes (the stored token must still match). */
export async function dropGone(
  db: D1Database,
  passId: string,
  credentialGeneration: number,
  devices: readonly { deviceId: string; pushToken: string }[],
): Promise<void> {
  if (devices.length === 0) return;
  await batch(
    db,
    devices.map((d) =>
      stmt(
        db,
        `DELETE FROM registrations WHERE pass_id = ? AND device_id = ? AND credential_generation = ?
         AND COALESCE(push_token, (SELECT push_token FROM devices
           WHERE device_id = registrations.device_id AND identity_id = registrations.identity_id)) = ?`,
        [passId, d.deviceId, credentialGeneration, d.pushToken],
      ),
    ),
  );
}
