import type { z } from 'zod';
import type { ScanOutcome } from '../../../shared/contracts/scan.ts';
import type {
  ScanBatchRequestSchema,
  ScanBatchResultSchema,
} from '../../../shared/contracts/scan-session.ts';
import { classifyRollingRead } from '../../../shared/rolling-code.ts';
import {
  CLIENT_TS_MAX_AGE_MS,
  CLIENT_TS_SLACK_MS,
  offlineModeOf,
} from '../../../shared/scan-offline.ts';
import { isKioskRole, isScreenRole } from '../../../shared/scan-roles.ts';
import { AppError, ForbiddenError, RateLimitedError } from '../../platform/errors.ts';
import { safeEqualBytes } from '../../platform/ids.ts';
import { checkRateLimit } from '../../platform/rate-limit.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { act } from './act.ts';
import { type ScanActor, scopeSessionId } from './actor.ts';
import { loadPauseWindow, recordedReason } from './batch-pause-window.ts';
import { finishedRead, isResent } from './batch-resend.ts';
import { ONLINE_SLACK_MS, sessionAcceptsAt } from './batch-session-window.ts';
import { drainAdmitted, loadTypeWindow } from './batch-type-window.ts';
import { recordRefused } from './device-type-applied.ts';
import { deepFreeze } from './freeze.ts';
import { requireOfflineQueue } from './offline-policy.ts';
import { sealOpener } from './offline-seal.ts';
import { bare, unknownOutcome } from './outcome.ts';
import { practicePrintAliasOf } from './practice-print-alias.ts';
import { markScanOffline } from './repo-act-claim.ts';
import { codesChangedAfter, codesChangedAt } from './repo-batch-codes.ts';
import { contactFloorOf } from './repo-device.ts';
import { offlineReadOf, recordOfflineRead, rosterAtOf, sessionChanges } from './repo-roster.ts';
import { scanByKey } from './repo-scans.ts';
import { getStaff } from './repo-staff.ts';
import { rollingHoldsAt } from './rolling-door.ts';
import { rosterSig } from './roster.ts';
import { cloneObservedScanActor } from './scanning-workspace-observation.ts';

/** The staff id a door claims, kept only when it names staff of this org; anything else is stored as no claim. */
async function claimedStaffOf(
  ctx: ServiceContext,
  actor: ScanActor,
  id: string | undefined,
  seen: Map<string, boolean>,
): Promise<string | null> {
  if (!id) return null;
  let known = seen.get(id);
  if (known === undefined) {
    known = (await getStaff(ctx.env.DB, actor.orgId, id)) !== null;
    seen.set(id, known);
    if (!known)
      ctx.log.info('scan.batch.claim_unknown', { orgId: actor.orgId, code: 'CLAIM_UNKNOWN' });
  }
  return known ? id : null;
}

type Request = z.infer<typeof ScanBatchRequestSchema>;
type Item = Request['items'][number];
type Result = z.infer<typeof ScanBatchResultSchema>['items'][number];
type Door = NonNullable<Item['door']>;

/**
 * How the server will treat the door's own word for a read. Nothing here lets a read in: `act`
 * decides every item again from the live pass. This only labels the record and refuses a read made
 * on a list that had already expired.
 *  - `refused`: the door turned the code away. It is recorded and never acted on.
 *  - `listed`: counts only under the offline list mode and a roster stamp this server signed.
 *  - anything else is `unverified`.
 */
async function doorOf(
  ctx: ServiceContext,
  actor: ScanActor,
  item: Item,
  code: string | null,
  roster: Request['roster'],
): Promise<{ door: Door; expired: boolean }> {
  if (item.door === 'refused') return { door: 'refused', expired: false };
  // A rolling value cannot be checked on the door: it counts as static, whatever the list says (D14).
  if (
    item.door !== 'listed' ||
    offlineModeOf(actor.settings) !== 'list' ||
    !roster ||
    classifyRollingRead(code).kind === 'rolling'
  )
    return { door: 'unverified', expired: false };
  const want = await rosterSig(ctx, actor, roster.asOf, roster.validUntil);
  const enc = new TextEncoder();
  if (!safeEqualBytes(enc.encode(want), enc.encode(roster.sig)))
    return { door: 'unverified', expired: false };
  return { door: 'listed', expired: item.clientTs > roster.validUntil };
}

const endedOutcome = (at: number): ScanOutcome => ({
  ...unknownOutcome().outcome,
  kind: 'heads_up',
  reason: 'ended',
  at,
});

/**
 * `POST /batch`: a device's queued reads, oldest first, each through the same `act` as an online scan
 * under its own idempotency key. First scan wins across every door, online or not: a read that loses
 * (pass voided, already in elsewhere, not found) is recorded as such and returned as a `conflict`. An
 * exit never loses for the pass's state (OC4).
 *  - Stop refuses the whole batch.
 *  - A read stamped over 5 minutes ahead is clamped to now; one older than the roster's life is
 *    recorded as `ended` and changes nothing.
 *  - A read dated before the later of the door's last online contact and its list's `asOf` was made
 *    when the door could not have been offline: it is taken at server time and recorded `late`.
 *  - An upload repeated whole or in part returns the first answers.
 *  - A sealed item with no `door` confirms an online read: the first answer if it landed, else none; never recorded.
 */
export async function syncBatch(
  ctx: ServiceContext,
  actor: ScanActor,
  request: Request,
  /** A kiosk's batch records its reads as kiosk scans. */
  via?: 'kiosk_scan',
): Promise<{ items: Result[] }> {
  requireOfflineQueue(actor);
  const now = ctx.clock.now();
  const order = request.items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => a.item.clientTs - b.item.clientTs || a.index - b.index);
  const results: Result[] = [];
  const openSealed = sealOpener(ctx, actor, 'scan');
  const sessionId = scopeSessionId(actor);
  const changes = sessionId ? await sessionChanges(ctx.env.DB, sessionId) : [];
  const codesAt = await codesChangedAt(ctx.env.DB, actor);
  // Both are kept by the server, none by the device: the last list it served, and the last contact (any
  // request but an upload) before this one, as read at the start of the request, or the contact before a
  // silence while the reconnect grace lasts (`contactFloorOf`). An upload, however many
  // chunks it takes, never moves it; a contact is stamped at most once a minute, which is the slack on top
  // of the clock drift below.
  const floor = actor.scanner
    ? Math.max(await rosterAtOf(ctx.env.DB, actor.scanner.id), contactFloorOf(actor.scanner, now))
    : 0;
  const typeWindow = await loadTypeWindow(
    ctx.env.DB,
    actor,
    order[0]?.item.clientTs ?? now,
    ONLINE_SLACK_MS,
    floor,
  );
  // A kiosk's read dated inside a pause window was made while it was held, whenever it syncs.
  const pausedAt =
    via === 'kiosk_scan'
      ? await loadPauseWindow(ctx.env.DB, actor, order[0]?.item.clientTs ?? now, now)
      : () => false;
  // A kiosk reaching `/batch` (not its own `/kiosk/batch`) is a door's queue drained after a switch: it is judged like a screen's.
  const screen =
    !!actor.scanner &&
    (isScreenRole(actor.scanner.deviceRole) || (!via && isKioskRole(actor.scanner.deviceRole)));
  // A screen has no signed-in person: the role the door runs under without one, if its settings name one.
  const screenRole = screen ? (actor.role ?? actor.settings.roleWithoutSignIn ?? null) : null;
  if (screen && actor.scanner) {
    actor.role = screenRole;
    // The reads were made at a door: they are judged as one, and only those a switch window covers stand.
    actor.scanner = { ...actor.scanner, deviceRole: 'scan' };
  } else if (actor.role === null) throw new ForbiddenError('Sign in to scan.', 'STAFF_REQUIRED');
  // The same key the guard charged, so a key's upload spends its own budget and not the terminal's.
  const batchKey = `b:${actor.apiKeyId ? `k:${actor.apiKeyId}:` : ''}${actor.actorKey}`;
  const claimed = new Map<string, boolean>();
  for (const { item, index } of order) {
    const resent = isResent(item);
    const landed = resent ? await finishedRead(ctx.env.DB, actor.actorKey, item) : null;
    if (resent && landed === null) continue;
    const read = await offlineReadOf(ctx.env.DB, actor.actorKey, item.idempotencyKey);
    // Every read not recorded yet is charged to the batch budget, apart from live scans (`RL_SCAN`), so a door
    // draining its queue never 429s the next live read. Past the budget the rest stays queued: what was
    // answered is returned, and only a request that answers nothing is a 429.
    if (!read.recorded && !(await checkRateLimit(ctx.env, 'RL_SCAN_BATCH', batchKey))) {
      if (results.length === 0) throw new RateLimitedError();
      break;
    }
    // A sealed code is opened before anything else reads it; one that does not open is recorded and never acted on.
    const code =
      item.sealed && item.door !== 'refused'
        ? await openSealed(item.idempotencyKey, item.sealed)
        : (item.code ?? null);
    // A confirm whose seal does not open is not an answer for a read that landed.
    if (resent && code === null) continue;
    const checked = await doorOf(ctx, actor, item, code, request.roster);
    const { expired } = checked;
    // An unattended kiosk's read counts only when it matched a roster this server signed: anything else is
    // recorded as refused, counted and never acted on.
    const unlisted = via === 'kiosk_scan' && checked.door === 'unverified';
    const door: Door = unlisted ? 'refused' : checked.door;
    if (unlisted)
      ctx.log.info('scan.batch.kiosk_unlisted', { orgId: actor.orgId, code: 'KIOSK_UNLISTED' });
    const unreadable = door !== 'refused' && code === null;
    // The door's own date is trusted only for a read the list vouched for (a roster this server signed),
    // and only after the floor the server keeps (last online contact, last list download). Any other
    // read is taken at server time.
    // A rolling read is held to the same floor: its value is re-checked at the time it was read, which only
    // means something when that time is bounded below by the server's own record of the device.
    const rolled = classifyRollingRead(code);
    const vouched = door === 'listed' || rolled.kind === 'rolling';
    const late = door !== 'refused' && item.clientTs < (vouched ? floor : now) - ONLINE_SLACK_MS;
    const clientTs = late || item.clientTs > now + CLIENT_TS_SLACK_MS ? now : item.clientTs;
    let outcome: ScanOutcome;
    let scanId: string | null = null;
    // A read made under a type the device has since been switched out of, outside the rule for its change.
    // A replay of a read acted before the switch answers its first run, not `ended`: found by its offline
    // record, or by its scan when the first run stopped before recording it.
    // Only a finished claim is a replay: an unfinished one is reopened by `act` and keeps the type window.
    const claim =
      door === 'refused' || read.scanId !== null
        ? null
        : (landed ?? (await scanByKey(ctx.env.DB, actor.actorKey, item.idempotencyKey)));
    const replayed = door !== 'refused' && (read.scanId !== null || claim?.state === 'done');
    const byWindow = door === 'refused' || replayed ? null : typeWindow(item.clientTs);
    // A screen (Customer, Monitor) drains what it queued as a door, never more: only a read inside the window of
    // a switch it has undergone stands, and only under a role the server can name for it.
    const covering = screen ? typeWindow.open(item.clientTs) : null;
    const fromDoor = covering?.from_type === 'scanner' || covering?.from_type === 'operator';
    const barred =
      screen &&
      door !== 'refused' &&
      !replayed &&
      (!screenRole || !fromDoor || !drainAdmitted(covering, now));
    const heldRead = door !== 'refused' && !replayed && pausedAt(item.clientTs);
    const crossed = byWindow ?? (barred ? covering : null);
    const taken =
      !barred && (door === 'refused' || sessionAcceptsAt(actor, clientTs, changes) || replayed);
    if (door === 'refused' || code === null) outcome = bare(unknownOutcome().outcome);
    else if (
      rolled.kind === 'rolling' &&
      !crossed &&
      landed === null &&
      !expired &&
      taken &&
      !(await rollingHoldsAt(ctx, actor, rolled, clientTs))
    )
      // The value does not hold at the time it was read: recorded, never acted on.
      outcome = { ...bare(unknownOutcome().outcome), reason: 'rolling_failed', at: clientTs };
    else if (
      crossed ||
      barred ||
      heldRead ||
      expired ||
      !taken ||
      now - item.clientTs > CLIENT_TS_MAX_AGE_MS
    )
      outcome = endedOutcome(item.clientTs);
    else {
      // Judged by the set in force now (fail closed); a set changed since the read is recorded.
      if (codesChangedAfter(codesAt, item.clientTs))
        ctx.log.info('scan.batch.codes_changed', {
          orgId: actor.orgId,
          code: 'CODES_CHANGED_AFTER_READ',
        });
      // A queued paper print code maps to the person's own pass, as a live scan does.
      const asRead = { code, method: item.method };
      const aliased = await practicePrintAliasOf(ctx, actor, asRead);
      // The daily gate is the day the door read the code, not the day it synced.
      const done = await act(
        ctx,
        deepFreeze({ ...cloneObservedScanActor(actor), gateAt: clientTs }),
        {
          idempotencyKey: item.idempotencyKey,
          input: aliased ?? asRead,
          ...(aliased ? { hashCode: code } : {}),
          clientTs,
          ...(door === 'unverified' ? { unverified: true } : {}),
          actionId: 'auto',
          ...(via ? { via } : {}),
          ...(item.direction ? { direction: item.direction } : {}),
        },
      );
      outcome = bare(done.outcome);
      scanId = outcome.scanId;
      // A replay was labelled by its first run, unless that stopped between the scan and its label.
      if (scanId && !resent && (!done.outcome.replay || !read.recorded))
        await markScanOffline(
          ctx.env.DB,
          { id: scanId, orgId: actor.orgId, mode: actor.mode },
          door,
          // A Look up record's read, at the time the door gave: a read moved to server time claims no origin.
          item.origin === 'identify' && clientTs === item.clientTs,
        );
    }
    if (late && !resent)
      ctx.log.info('scan.batch.read_before_contact', {
        orgId: actor.orgId,
        code: 'READ_BEFORE_CONTACT',
        gapMs: floor - item.clientTs,
      });
    const conflict = door !== 'refused' && outcome.kind !== 'ok';
    if (resent) {
      results[index] = { idempotencyKey: item.idempotencyKey, outcome, conflict: false };
      continue;
    }
    const { changes: inserted } = await recordOfflineRead(ctx.env.DB, {
      id: ctx.ids.id(),
      actorKey: actor.actorKey,
      idempotencyKey: item.idempotencyKey,
      orgId: actor.orgId,
      mode: actor.mode,
      sessionId: scopeSessionId(actor),
      scannerId: actor.scanner?.id ?? null,
      door,
      scanId,
      outcome: outcome.kind === 'ok' || outcome.kind === 'heads_up' ? outcome.kind : 'refused',
      reason: recordedReason({ unreadable, crossed: !!crossed, heldRead }, outcome.reason),
      conflict,
      late,
      clientTs: item.clientTs,
      recordedTs: outcome.at ?? clientTs,
      syncedAt: now,
      claimedStaffId: await claimedStaffOf(ctx, actor, item.staffId, claimed),
    });
    // The count is best effort: a paused or ended session refuses the grant, and the upload still answers.
    if (crossed && !unreadable && inserted > 0)
      await recordRefused(ctx, actor, crossed.id).catch((error) =>
        error instanceof AppError
          ? ctx.log.warn('scan.batch.refused_not_counted', { orgId: actor.orgId, code: error.code })
          : ctx.log.error('scan.batch.refused_not_counted', {
              orgId: actor.orgId,
              code: 'REFUSED_COUNT_FAILED',
            }),
      );
    results[index] = {
      idempotencyKey: item.idempotencyKey,
      outcome,
      conflict,
      ...(unreadable ? { unreadable: true } : {}),
    };
  }
  // Compacted: a read left unanswered is simply absent, and the device keeps it queued.
  return { items: results.filter((r): r is Result => r !== undefined) };
}
