import type { z } from 'zod';
import type {
  PassNoteSyncItem,
  PassNoteSyncRequestSchema,
  PassNoteSyncResult,
} from '../../../shared/contracts/scan-history.ts';
import { ForbiddenError, RateLimitedError } from '../../platform/errors.ts';
import { enforceRateLimit } from '../../platform/rate-limit.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './actor.ts';
import { mayWriteNotes } from './history-scope.ts';
import { classify } from './identify-project.ts';
import { addNote, assertNoteDevice, noteOf, passFor } from './notes.ts';
import { type SealOpener, sealOpener } from './offline-seal.ts';
import { noteByDeviceKey } from './repo-notes.ts';
import { holderChangedSince } from './repo-notes-holder.ts';
import { resolveOutcome } from './resolve-outcome.ts';

type Item = PassNoteSyncResult['items'][number];
type DropCode = Extract<Item, { status: 'dropped' }>['code'];

/** The limiter's window: a spent limit is open again after this. */
const LIMIT_WINDOW_MS = 60_000;

/** A target resolves to a pass, or to the drop that says why not. */
type Target = { passId: string } | { drop: 'NOTE_SEAL' | 'NOTE_TARGET' };

const DROPS = new Set<string>(['NOTE_CAP', 'NOTE_DEVICE_CAP', 'PASS_NOT_FOUND']);

/** The pass a queued note is for: its id, or the one its code identifies as the door would read it. */
async function targetPass(
  ctx: ServiceContext,
  actor: ScanActor,
  item: PassNoteSyncItem,
  open: SealOpener,
): Promise<Target> {
  if ('passId' in item.target) return { passId: item.target.passId };
  // A sealed code is opened before anything reads it; one that does not open is dropped with no charge.
  const code =
    'sealed' in item.target
      ? await open(item.idempotencyKey, item.target.sealed)
      : item.target.code;
  if (code === null) return { drop: 'NOTE_SEAL' };
  // A spent limit throws out of the item: the batch loop answers it and the rest as limited.
  await enforceRateLimit(ctx.env, 'RL_SCAN_LOOKUP', actor.actorKey);
  const ev = await resolveOutcome(ctx, actor, {
    idempotencyKey: ctx.ids.ordered(ctx.clock.now()),
    clientTs: ctx.clock.now(),
    input: { code, method: item.target.method },
  });
  // A static code on a rolling pass resolves as refused, so it is never a target.
  const passId = classify(ev).outcome === 'identified' ? ev.evaluatedSnapshot?.pass.id : undefined;
  return passId ? { passId } : { drop: 'NOTE_TARGET' };
}

async function syncOne(
  ctx: ServiceContext,
  actor: ScanActor,
  item: PassNoteSyncItem,
  open: SealOpener,
): Promise<Item> {
  const key = item.idempotencyKey;
  const drop = (code: DropCode): Item => ({ status: 'dropped', idempotencyKey: key, code });
  const scanner = actor.scanner;
  const earlier = scanner
    ? await noteByDeviceKey(
        ctx.env.DB,
        {
          orgId: actor.orgId,
          mode: actor.mode,
          scannerId: scanner.id,
          passId: 'passId' in item.target ? item.target.passId : undefined,
        },
        key,
      )
    : null;
  // A replay counts only while its pass is live and in this device's scope; otherwise the normal path decides.
  if (
    earlier &&
    (await passFor(ctx, actor, earlier.pass_id).then(
      () => true,
      () => false,
    ))
  )
    return { status: 'saved', idempotencyKey: key, note: noteOf(actor, earlier) };
  const target = await targetPass(ctx, actor, item, open);
  if ('drop' in target) return drop(target.drop);
  const { passId } = target;
  try {
    // Only a transfer (a holder change after the note was written) can make a queued note wrong, so only that is checked against the client's time; a later time is clamped to now.
    const since = Math.min(item.clientTs, ctx.clock.now());
    const pass = await passFor(ctx, actor, passId);
    if (await holderChangedSince(ctx.env.DB, actor.orgId, pass.id, since))
      return drop('NOTE_HOLDER_CHANGED');
    const note = await addNote(
      ctx,
      actor,
      passId,
      { body: item.body, idempotencyKey: key },
      // A code was charged once as a lookup; a pass id is charged here.
      'passId' in item.target,
    );
    return { status: 'saved', idempotencyKey: key, note };
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (error instanceof Error && code && DROPS.has(code)) {
      ctx.log.info('scan.note.sync_dropped', { orgId: actor.orgId, code });
      return drop(code as DropCode);
    }
    throw error;
  }
}

/** `POST /scan/notes/sync`: queued notes in order. A refused one is dropped with its code, never retried. */
export async function syncNotes(
  ctx: ServiceContext,
  actor: ScanActor,
  req: z.infer<typeof PassNoteSyncRequestSchema>,
): Promise<PassNoteSyncResult> {
  assertNoteDevice(actor);
  if (!actor.scanner || !mayWriteNotes(actor, ctx.clock.now(), false))
    throw new ForbiddenError('Only Desk staff can add notes.', 'NOTE_ROLE');
  const items: Item[] = [];
  const open = sealOpener(ctx, actor, 'note');
  let limited = false;
  for (const item of req.items) {
    if (!limited) {
      try {
        items.push(await syncOne(ctx, actor, item, open));
        continue;
      } catch (error) {
        if (!(error instanceof RateLimitedError)) throw error;
        limited = true;
      }
    }
    items.push({ status: 'limited', idempotencyKey: item.idempotencyKey });
  }
  return limited ? { items, retryAfterMs: LIMIT_WINDOW_MS } : { items };
}
