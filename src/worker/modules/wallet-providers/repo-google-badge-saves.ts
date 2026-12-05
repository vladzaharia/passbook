import { first, run, stmt } from '../../platform/db.ts';
import { googlePassClassRejected } from './repo-google-class-write.ts';
import type { TenantScope } from './repo-projection-store.ts';

/** The steps a hold runs after `held_at` commits, in order; each is retried until it lands. */
export const HOLD_STEPS = ['rotate', 'audit', 'notice'] as const;
export type HoldStep = (typeof HOLD_STEPS)[number];

/**
 * The three statements `putGoogleCallbackReceipt` adds to its batch (design bl15 §4). All need the receipt row
 * of this batch, so a replayed nonce counts once; the count needs an active staff badge link on a rolling
 * pass, so any other pass writes no row. The hold sets `held_at` once, when saves less removals reach 2, with its
 * pending steps; the third statement marks the instance dirty in the same transaction so the INACTIVE overlay
 * is queued even if every later step fails.
 */
export function googleBadgeSaveStmts(
  db: D1Database,
  b: { instanceId: string; orgId: string; mode: string; passId: string },
  event: { receiptId: string; type: 'save' | 'del'; now: number },
): [D1PreparedStatement, D1PreparedStatement, D1PreparedStatement] {
  const receipt =
    'EXISTS (SELECT 1 FROM wallet_google_callback_receipts WHERE id = ? AND instance_id = ?)';
  return [
    stmt(
      db,
      `INSERT INTO wallet_google_badge_saves (instance_id, org_id, mode, pass_id, saves, dels)
      SELECT ?, ?, ?, ?, ?, ?
      WHERE ${receipt}
        AND EXISTS (SELECT 1 FROM scan_staff_badges sb
          WHERE sb.pass_id = ? AND sb.org_id = ? AND sb.ended_at IS NULL)
        AND EXISTS (SELECT 1 FROM pass_rolling pr WHERE pr.pass_id = ? AND pr.org_id = ?)
      ON CONFLICT(instance_id) DO UPDATE SET saves = saves + excluded.saves, dels = dels + excluded.dels`,
      [
        b.instanceId,
        b.orgId,
        b.mode,
        b.passId,
        event.type === 'save' ? 1 : 0,
        event.type === 'del' ? 1 : 0,
        event.receiptId,
        b.instanceId,
        b.passId,
        b.orgId,
        b.passId,
        b.orgId,
      ],
    ),
    stmt(
      db,
      `UPDATE wallet_google_badge_saves SET held_at = ?, hold_pending = ?
      WHERE instance_id = ? AND org_id = ? AND held_at IS NULL AND saves - dels >= 2 AND ${receipt}
      RETURNING instance_id`,
      [event.now, HOLD_STEPS.join(','), b.instanceId, b.orgId, event.receiptId, b.instanceId],
    ),
    stmt(
      db,
      `INSERT INTO wallet_provider_instance_dirty(instance_id, generation)
      SELECT instance_id, 1 FROM wallet_google_badge_saves WHERE instance_id = ? AND held_at = ?
      ON CONFLICT(instance_id) DO UPDATE SET generation = generation + 1, next_attempt_at = 0`,
      [b.instanceId, event.now],
    ),
  ];
}

/** True when the Google object of this instance was held by a second save. Sticky: no later sync lifts it. */
export async function googleInstanceHeld(db: D1Database, instanceId: string): Promise<boolean> {
  return (
    (await first(
      db,
      'SELECT 1 AS n FROM wallet_google_badge_saves WHERE instance_id = ? AND held_at IS NOT NULL',
      [instanceId],
    )) !== null
  );
}

/** The held instance, if any, of the pass's current credential generation: Replace codes starts a fresh one. */
const CURRENT_HELD = `FROM wallet_google_badge_saves h
  JOIN wallet_provider_instances i ON i.id = h.instance_id
  JOIN passes p ON p.id = i.pass_id AND p.org_id = i.org_id
  WHERE h.pass_id = ? AND h.org_id = ? AND h.held_at IS NOT NULL AND i.provider = 'google'
    AND i.retirement_requested_at IS NULL AND i.credential_generation = p.credential_generation`;

/** True when a held Google instance of the pass's current generation exists. */
export async function googlePassHeld(
  db: D1Database,
  pass: { id: string; orgId: string },
): Promise<boolean> {
  return (await first(db, `SELECT 1 AS n ${CURRENT_HELD} LIMIT 1`, [pass.id, pass.orgId])) !== null;
}

/** A Google offer is not made for a pass whose class Google rejected or whose current instance is held. */
export async function googleOfferBlocked(
  db: D1Database,
  pass: TenantScope & { id: string },
): Promise<boolean> {
  if (await googlePassClassRejected(db, pass)) return true;
  return googlePassHeld(db, pass);
}

/** The hold steps of this instance that have not landed yet, with what they need; null when none. */
export async function pendingHoldSteps(
  db: D1Database,
  instanceId: string,
): Promise<{ orgId: string; passId: string; mode: 'live' | 'test'; steps: HoldStep[] } | null> {
  const r = await first<{
    org_id: string;
    pass_id: string;
    mode: 'live' | 'test';
    hold_pending: string | null;
  }>(
    db,
    `SELECT org_id, pass_id, mode, hold_pending FROM wallet_google_badge_saves
    WHERE instance_id = ? AND held_at IS NOT NULL AND hold_pending IS NOT NULL AND hold_pending <> ''`,
    [instanceId],
  );
  if (!r?.hold_pending) return null;
  const steps = HOLD_STEPS.filter((s) => r.hold_pending?.split(',').includes(s));
  return { orgId: r.org_id, passId: r.pass_id, mode: r.mode, steps };
}

/** Records that a hold step landed; the last one empties `hold_pending`. */
export async function holdStepDone(
  db: D1Database,
  p: { instanceId: string; orgId: string },
  remaining: HoldStep[],
): Promise<void> {
  await run(
    db,
    'UPDATE wallet_google_badge_saves SET hold_pending = ? WHERE instance_id = ? AND org_id = ?',
    [remaining.length ? remaining.join(',') : null, p.instanceId, p.orgId],
  );
}

/** Queues a sync of the instance, not before `notBefore` (0 for now). */
export async function markInstanceDirty(
  db: D1Database,
  instanceId: string,
  notBefore: number,
): Promise<void> {
  await run(
    db,
    `INSERT INTO wallet_provider_instance_dirty(instance_id, generation, next_attempt_at) VALUES (?, 1, ?)
    ON CONFLICT(instance_id) DO UPDATE SET generation = generation + 1, next_attempt_at = excluded.next_attempt_at`,
    [instanceId, notBefore],
  );
}
