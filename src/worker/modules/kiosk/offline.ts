import type { z } from 'zod';
import type {
  KioskBatchRequestSchema,
  KioskBatchResultSchema,
  KioskRosterSchema,
} from '../../../shared/contracts/scan-kiosk-api.ts';
import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { syncBatch } from '../scan/batch.ts';
import type { ScanActor } from '../scan/guard.ts';
import { touchRosterAt } from '../scan/repo-roster.ts';
import { rosterFor } from '../scan/roster.ts';
import { kioskSettingsOf } from './lookup-gate.ts';
import { openCursor, sealCursor } from './offline-cursor.ts';
import { countKioskOffline } from './offline-limits.ts';
import { recordedKeys } from './repo-offline-reads.ts';

type Roster = z.infer<typeof KioskRosterSchema>;
type Batch = z.infer<typeof KioskBatchRequestSchema>;

/** Offline check-in is for a kiosk that checks people in with passes; anything else stays at the desk. */
function requireOfflineKiosk(actor: ScanActor): void {
  const k = kioskSettingsOf(actor);
  if (k?.direction !== 'in' || !k.entries.pass)
    throw new ConflictError('This Lobby does not check in offline.', 'OFFLINE_OFF');
}

/**
 * `GET /scan/kiosk/roster`: the session's offline list through the scanner's own rules (floor, scope,
 * policy), projected to hashes, status and state. The group ordinal is dropped.
 */
export async function kioskRoster(
  ctx: ServiceContext,
  actor: ScanActor,
  query: { cursor?: string; since?: number },
): Promise<Roster> {
  requireOfflineKiosk(actor);
  await countKioskOffline(ctx, actor, 'roster');
  const cursor = query.cursor ? await openCursor(ctx, query.cursor, actor.actorKey) : null;
  const full = await rosterFor(ctx, actor, cursor, query.since ?? null);
  if (actor.scanner)
    await touchRosterAt(ctx.env.DB, actor.scanner.id, actor.orgId, ctx.clock.now());
  return {
    entries: full.entries.map(({ h, status, state, day, refuse }) => ({
      h,
      status,
      state,
      ...(day ? { day } : {}),
      ...(refuse ? { refuse } : {}),
    })),
    cursor: full.cursor ? await sealCursor(ctx, full.cursor, actor.actorKey) : null,
    asOf: full.asOf,
    validUntil: full.validUntil,
    ...(full.sig ? { sig: full.sig } : {}),
  };
}

/**
 * `POST /scan/kiosk/batch`: the scanner's `syncBatch`, so the same floor, type window and idempotent
 * replay. A read counts only with a roster stamp this server signed (`syncBatch` refuses the rest, counted and
 * never acted on); the answer is
 * only whether each was recorded, never a verdict or a name.
 */
export async function kioskBatch(
  ctx: ServiceContext,
  actor: ScanActor,
  body: Batch,
): Promise<z.infer<typeof KioskBatchResultSchema>> {
  requireOfflineKiosk(actor);
  await countKioskOffline(ctx, actor, 'batch');
  // A re-send of a read the first run recorded keeps that answer, whatever roster it carries now: only the
  // reads not seen before go through the roster rule.
  const again = await recordedKeys(
    ctx.env.DB,
    actor.actorKey,
    body.items.map((i) => i.idempotencyKey),
  );
  const fresh = body.items.filter((i) => !again.has(i.idempotencyKey));
  const res =
    fresh.length === 0
      ? { items: [] }
      : await syncBatch(
          ctx,
          actor,
          {
            items: fresh.map((i) => ({
              idempotencyKey: i.idempotencyKey,
              code: i.code,
              method: i.method === 'hid' ? 'wedge' : i.method,
              clientTs: i.clientTs,
              door: body.roster ? ('listed' as const) : ('unverified' as const),
            })),
            ...(body.roster ? { roster: body.roster } : {}),
          },
          'kiosk_scan',
        );
  const done = new Set([...again, ...res.items.map((i) => i.idempotencyKey)]);
  return {
    items: body.items
      .filter((i) => done.has(i.idempotencyKey))
      .map((i) => ({ idempotencyKey: i.idempotencyKey, synced: true })),
  };
}
