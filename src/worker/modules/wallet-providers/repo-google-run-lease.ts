import { first, run } from '../../platform/db.ts';
import { UnavailableError } from '../../platform/errors.ts';

/**
 * System helper (platform runs have no org; never reach from a route). Claims a run for one job.
 * `busy`: another job holds an unexpired lease (the caller retries later, so a crashed holder's run
 * is picked up once its lease ends). `closed`: the run is finished or parked.
 */
export async function systemClaimRun(
  db: D1Database,
  id: string,
  now: number,
  leaseMs: number,
): Promise<{ attempt: number } | 'busy' | 'closed'> {
  const claimed = await first<{ attempt: number }>(
    db,
    `UPDATE identity_runs SET state = 'running', lease_until = ?, attempt = attempt + 1, updated_at = ?
     WHERE id = ? AND provider = 'google' AND state IN ('queued', 'running')
       AND (lease_until IS NULL OR lease_until < ?)
     RETURNING attempt`,
    [now + leaseMs, now, id, now],
  );
  if (claimed) return claimed;
  const open = await first<{ id: string }>(
    db,
    "SELECT id FROM identity_runs WHERE id = ? AND provider = 'google' AND state IN ('queued', 'running')",
    [id],
  );
  return open ? 'busy' : 'closed';
}

/** System helper (platform runs have no org; never reach from a route). Clears the lease of the claim `attempt` returned; a later holder's lease is left alone. */
export async function systemReleaseRun(db: D1Database, id: string, attempt: number): Promise<void> {
  await run(
    db,
    "UPDATE identity_runs SET lease_until = NULL WHERE id = ? AND provider = 'google' AND attempt = ?",
    [id, attempt],
  );
}

/**
 * Records a step and extends the lease of the claim `attempt` returned, as `enterStep` does but only
 * for that claim. Returns the run's new attempt, or null when another job has claimed the run since.
 */
export async function enterLeasedStep(
  db: D1Database,
  id: string,
  attempt: number,
  step: string,
  now: number,
  leaseUntil: number,
): Promise<number | null> {
  const row = await first<{ attempt: number }>(
    db,
    `UPDATE identity_runs SET step = ?, state = 'running', waiting_for = NULL, attempt = attempt + 1,
       lease_until = ?, updated_at = ?
     WHERE id = ? AND provider = 'google' AND attempt = ? AND state IN ('queued', 'running')
     RETURNING attempt`,
    [step, leaseUntil, now, id, attempt],
  );
  return row?.attempt ?? null;
}

/** Each step renews the lease, so a slow run is not claimed by a second job while it still works. */
export function leasedStepper(
  db: D1Database,
  id: string,
  lease: { attempt: number },
  leaseMs: number,
  now: () => number,
): (step: string) => Promise<void> {
  return async (step) => {
    const next = await enterLeasedStep(db, id, lease.attempt, step, now(), now() + leaseMs);
    if (next === null) throw new UnavailableError('Another job holds this run.', 'WALLET_RUN_BUSY');
    lease.attempt = next;
  };
}

/** Extends the lease of the claim `attempt` returned, for work inside a step that outlasts one lease. */
export async function renewRunLease(
  db: D1Database,
  id: string,
  attempt: number,
  leaseUntil: number,
): Promise<boolean> {
  const { changes } = await run(
    db,
    `UPDATE identity_runs SET lease_until = ?
     WHERE id = ? AND provider = 'google' AND attempt = ? AND state IN ('queued', 'running')`,
    [leaseUntil, id, attempt],
  );
  return changes === 1;
}
