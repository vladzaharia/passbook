import { PASS_NOTE_CAP } from '../../../shared/contracts/scan-history.ts';
import {
  IDENTIFY_NOTE_CAP,
  IDENTIFY_PASS_CAP,
  IDENTIFY_RECENT_CAP,
  type IdentifyRecord,
  type IdentifyResult,
  type ScanIdentifyRequest,
} from '../../../shared/contracts/scan-identify.ts';
import type { ScanReason } from '../../../shared/contracts/scan-reasons.ts';
import { SCAN_IDENTIFY_COPY } from '../../../shared/copy/scan-identify.ts';
import { classifyRollingRead, type RollingChannel } from '../../../shared/rolling-code.ts';
import { isStaffDeviceRole } from '../../../shared/scan-roles.ts';
import { keyedDigest } from '../../platform/crypto.ts';
import { ConflictError, ForbiddenError, ValidationError } from '../../platform/errors.ts';
import { IDEMPOTENCY_TTL_MS } from '../../platform/idempotency.ts';
import { enforceRateLimit } from '../../platform/rate-limit.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './actor.ts';
import { mayReadNotes } from './history-scope.ts';
import { classify, holderOf, passOf } from './identify-project.ts';
import { mayIdentify } from './identify-scope.ts';
import { grantReadMiss } from './misses.ts';
import { noteOf } from './notes.ts';
import { assertPickAllowed } from './pick-lookup.ts';
import { identifyByKey, recordIdentify } from './repo-identify.ts';
import { missWindow } from './repo-miss-authority.ts';
import { readNotes } from './repo-notes.ts';
import { scanReadAuthority } from './repo-read-authority.ts';
import { HISTORY_READ } from './repo-scan-history.ts';
import { resolveOutcome } from './resolve-outcome.ts';
import { resolveTag } from './resolve-tag.ts';
import { verifyRollingRead } from './rolling-verify.ts';
import type { ScanEvaluation } from './scan-evaluation.ts';
import { staleScanRead } from './stale-read.ts';

type Kind = ReturnType<typeof classify>;
type Live =
  | { kind: 'plain' }
  | { kind: 'live'; step: number; channel: RollingChannel; handleRef: string }
  | { kind: 'failed'; known: boolean };

/**
 * A code that is a rolling one must be live now. This reads the sealed row and checks the value; it
 * never raises the channel's mark, so the same step still checks the person in afterwards. A value that
 * fails on a handle that exists is `known`, as at the door: `code_expired`; otherwise the code is not found.
 */
async function liveRolling(
  ctx: ServiceContext,
  actor: ScanActor,
  code: string,
  passId: string | null,
): Promise<Live> {
  const rolled = classifyRollingRead(code);
  if (rolled.kind !== 'rolling') return { kind: 'plain' };
  const verdict = await verifyRollingRead(
    ctx,
    { orgId: actor.orgId, mode: actor.mode },
    rolled,
    'access',
    ctx.clock.now(),
  );
  if (verdict.ok && passId !== null && verdict.passId === passId)
    return {
      kind: 'live',
      step: verdict.step,
      channel: verdict.channel,
      handleRef: verdict.handleRef,
    };
  return { kind: 'failed', known: verdict.ok || verdict.reason !== 'not_found' };
}

/** The miss counter a `not_found` read counts in; no credential ref or pass is observed here. */
const countRollingMiss = (ctx: ServiceContext, actor: ScanActor) =>
  grantReadMiss(ctx, actor, { refs: [], unchanged: missWindow('{org} IS NOT NULL', []) });

/** What a retry of a key must repeat: the same code, pass or tag, and the same start. A hash, never the code. */
const inputHash = (
  ctx: ServiceContext,
  actor: ScanActor,
  input: ScanIdentifyRequest['input'],
  via: string,
) =>
  keyedDigest(
    ctx.env,
    'scan-identify-input.v2',
    JSON.stringify({ input, via, org: actor.orgId, mode: actor.mode }),
  );

/** A tag linked to a person: the passes the resolve tried after the one it chose, up to the cap. */
async function otherPasses(
  ctx: ServiceContext,
  actor: ScanActor,
  req: Omit<Parameters<typeof resolveOutcome>[2], 'input'>,
  first: ScanEvaluation,
): Promise<ScanEvaluation[]> {
  const chosen = first.evaluatedSnapshot?.pass.id;
  const ids = (first.outcome.tag?.passes ?? [])
    .map((p) => p.passId)
    .filter((id): id is string => id !== null && id !== chosen);
  const more: ScanEvaluation[] = [];
  for (const passId of [...new Set(ids)].slice(0, IDENTIFY_PASS_CAP - 1)) {
    const ev = await resolveOutcome(ctx, actor, { ...req, input: { passId, method: 'nfc' } });
    if (ev.evaluatedSnapshot && classify(ev).outcome === 'identified') more.push(ev);
  }
  return more;
}

type ResolveReq = Omit<Parameters<typeof resolveOutcome>[2], 'input'>;

/** The record of one identified read: its passes, holder and recent scans, and the notes this actor may read. */
async function project(
  ctx: ServiceContext,
  actor: ScanActor,
  base: ResolveReq,
  input: ScanIdentifyRequest['input'],
  first: ScanEvaluation,
  step: number | null,
): Promise<{ record: IdentifyRecord; notesShown: number } | null> {
  const snapshot = first.evaluatedSnapshot?.pass;
  if (!snapshot) return null;
  const now = ctx.clock.now();
  const rest = 'tag' in input ? await otherPasses(ctx, actor, base, first) : [];
  const passes = [passOf(first, step !== null), ...rest.map((ev) => passOf(ev, false))].filter(
    (p) => p !== null,
  );
  const head = holderOf(first);
  const record: IdentifyRecord = {
    holder: head.holder,
    passes,
    recent: head.recent.slice(0, IDENTIFY_RECENT_CAP),
  };
  let notesShown = 0;
  if (mayReadNotes(actor, now)) {
    const read = await readNotes(
      ctx.env.DB,
      scanReadAuthority(actor, { now, read: HISTORY_READ, templateId: snapshot.templateId }),
      {
        passId: snapshot.id,
        templateId: snapshot.templateId,
        generation: snapshot.credentialGeneration,
        limit: PASS_NOTE_CAP,
        also: rest.flatMap((ev) => {
          const pass = ev.evaluatedSnapshot?.pass;
          return pass
            ? [
                {
                  passId: pass.id,
                  templateId: pass.templateId,
                  generation: pass.credentialGeneration,
                },
              ]
            : [];
        }),
      },
    );
    if (!read.authorized) throw await staleScanRead(ctx, actor);
    const items = read.rows.slice(0, IDENTIFY_NOTE_CAP).map((row) => noteOf(actor, row));
    notesShown = items.length;
    record.notes = { items, total: read.rows.length };
  }
  return { record, notesShown };
}

/**
 * `POST /scan/identify`: who is this, read-only. It resolves like the door does and shows the same
 * facts, but never writes a scan, a count, usage or a hub event, and never uses up a rolling step.
 * A retried key is looked up first: the same input answers from the stored row, another input is refused.
 */
export async function identify(
  ctx: ServiceContext,
  actor: ScanActor,
  req: ScanIdentifyRequest,
): Promise<IdentifyResult> {
  if (actor.scanner && !isStaffDeviceRole(actor.scanner.deviceRole))
    throw new ForbiddenError(SCAN_IDENTIFY_COPY.errors.IDENTIFY_DEVICE, 'IDENTIFY_DEVICE');
  if (!mayIdentify(actor))
    throw new ForbiddenError(
      SCAN_IDENTIFY_COPY.errors.IDENTIFY_NOT_ALLOWED,
      'IDENTIFY_NOT_ALLOWED',
    );
  const { via, helpRequestId, ...base } = req;
  if (helpRequestId !== undefined) throw new ValidationError('helpRequestId is not accepted yet.');
  const input = base.input;
  assertPickAllowed(actor, input);
  await enforceRateLimit(ctx.env, 'RL_SCAN_LOOKUP', `identify:${actor.actorKey}`);
  const hash = await inputHash(ctx, actor, input, via);
  const found = await identifyByKey(ctx.env.DB, actor, base.idempotencyKey);
  // Past the idempotency window a key is fresh input: it replays nothing and conflicts with nothing.
  const prior = found && found.at > ctx.clock.now() - IDEMPOTENCY_TTL_MS ? found : null;
  if (prior && prior.input_hash !== hash)
    throw new ConflictError(SCAN_IDENTIFY_COPY.errors.IDENTIFY_KEY_REUSED, 'IDENTIFY_KEY_REUSED');
  const stored = prior?.outcome === 'identified' ? prior.pass_id : null;
  const read = (): Promise<ScanEvaluation> =>
    'tag' in input
      ? resolveTag(ctx, actor, { ...base, input })
      : resolveOutcome(ctx, actor, {
          ...base,
          input: stored ? { passId: stored, method: 'nfc' as const } : input,
        });
  if (prior && stored === null)
    return {
      id: prior.id,
      at: prior.at,
      outcome: prior.outcome,
      ...(prior.reason ? { reason: prior.reason as ScanReason } : {}),
    };
  const first = await read();
  let step: number | null = prior ? prior.rolling_step : null;
  let channel: RollingChannel | null = null;
  let handleRef: string | null = null;
  let kind: Kind = classify(first);
  if (!prior && 'code' in input && classifyRollingRead(input.code).kind === 'rolling') {
    const live = await liveRolling(
      ctx,
      actor,
      input.code,
      kind.outcome === 'identified' ? (first.evaluatedSnapshot?.pass.id ?? null) : null,
    );
    if (live.kind === 'live') {
      step = live.step;
      channel = live.channel;
      handleRef = live.handleRef;
    } else if (live.kind === 'failed' && kind.outcome !== 'refused') {
      const counted = kind.outcome === 'not_found';
      kind = live.known
        ? { outcome: 'refused', reason: 'code_expired' }
        : { outcome: 'not_found', reason: 'not_found' };
      // A code that is a known handle's but not live is a miss like a not_found one; the first read counted that one.
      if (live.known && !counted) await countRollingMiss(ctx, actor);
    }
  }
  const shown =
    kind.outcome === 'identified' ? await project(ctx, actor, base, input, first, step) : null;
  if (prior)
    return {
      id: prior.id,
      at: prior.at,
      outcome: kind.outcome,
      ...(kind.reason ? { reason: kind.reason } : {}),
      ...(shown ? { record: shown.record } : {}),
    };
  const now = ctx.clock.now();
  const row = await recordIdentify(ctx, actor, {
    id: ctx.ids.ordered(now),
    at: now,
    outcome: kind.outcome,
    reason: kind.reason ?? null,
    passId: shown ? (first.evaluatedSnapshot?.pass.id ?? null) : null,
    templateId: shown ? (first.evaluatedSnapshot?.pass.templateId ?? null) : null,
    method: 'tag' in input ? 'nfc' : input.method,
    via,
    rollingStep: step,
    rollingChannel: channel,
    rollingHandleRef: handleRef,
    notesShown: shown?.notesShown ?? 0,
    recentShown: shown?.record.recent.length ?? 0,
    idempotencyKey: base.idempotencyKey,
    inputHash: hash,
  });
  return {
    id: row.id,
    at: row.at,
    outcome: kind.outcome,
    ...(kind.reason ? { reason: kind.reason } : {}),
    ...(shown ? { record: shown.record } : {}),
  };
}
