import { PASS_NOTE_CAP } from '../../../shared/contracts/scan-history.ts';
import {
  IDENTIFY_NOTE_CAP,
  IDENTIFY_PASS_CAP,
  IDENTIFY_RECENT_CAP,
  type IdentifyRecord,
  type IdentifyResult,
  type ScanIdentifyRequest,
} from '../../../shared/contracts/scan-identify.ts';
import { SCAN_IDENTIFY_COPY } from '../../../shared/copy/scan-identify.ts';
import { classifyRollingRead } from '../../../shared/rolling-code.ts';
import { isStaffDeviceRole } from '../../../shared/scan-roles.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import { enforceRateLimit } from '../../platform/rate-limit.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './actor.ts';
import { mayReadNotes } from './history-scope.ts';
import { classify, holderOf, passOf } from './identify-project.ts';
import { mayIdentify } from './identify-scope.ts';
import { noteOf } from './notes.ts';
import { assertPickAllowed } from './pick-lookup.ts';
import { recordIdentify } from './repo-identify.ts';
import { readNotes } from './repo-notes.ts';
import { scanReadAuthority } from './repo-read-authority.ts';
import { HISTORY_READ } from './repo-scan-history.ts';
import { resolveOutcome } from './resolve-outcome.ts';
import { resolveTag } from './resolve-tag.ts';
import { verifyRollingRead } from './rolling-verify.ts';
import type { ScanEvaluation } from './scan-evaluation.ts';
import { staleScanRead } from './stale-read.ts';

const unknownRead = (ev: ScanEvaluation): ScanEvaluation => ({
  outcome: { ...ev.outcome, kind: 'refused', reason: 'not_found', card: null, display: null },
  evaluatedSnapshot: null,
  credentialContext: null,
});

/**
 * A code that is a rolling one must be live now. This reads the sealed row and checks the value; it
 * never raises the channel's mark, so the same step still checks the person in afterwards.
 */
async function liveRolling(
  ctx: ServiceContext,
  actor: ScanActor,
  code: string,
  passId: string,
): Promise<{ step: number } | null | 'plain'> {
  const rolled = classifyRollingRead(code);
  if (rolled.kind !== 'rolling') return 'plain';
  const verdict = await verifyRollingRead(
    ctx,
    { orgId: actor.orgId, mode: actor.mode },
    rolled,
    'access',
    ctx.clock.now(),
  );
  return verdict.ok && verdict.passId === passId ? { step: verdict.step } : null;
}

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

/**
 * `POST /scan/identify`: who is this, read-only. It resolves like the door does and shows the same
 * facts, but never writes a scan, a count, usage or a hub event, and never uses up a rolling step.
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
  const { via, helpRequestId: _help, ...base } = req;
  const input = base.input;
  assertPickAllowed(actor, input);
  await enforceRateLimit(ctx.env, 'RL_SCAN_LOOKUP', `identify:${actor.actorKey}`);
  let first =
    'tag' in input
      ? await resolveTag(ctx, actor, { ...base, input })
      : await resolveOutcome(ctx, actor, { ...base, input });
  let step: number | null = null;
  let kind = classify(first);
  if (kind.outcome === 'identified' && first.evaluatedSnapshot && 'code' in input) {
    const rolled = await liveRolling(ctx, actor, input.code, first.evaluatedSnapshot.pass.id);
    if (rolled === null) {
      first = unknownRead(first);
      kind = classify(first);
    } else if (rolled !== 'plain') step = rolled.step;
  }
  const now = ctx.clock.now();
  const method = 'tag' in input ? 'nfc' : input.method;
  let record: IdentifyRecord | undefined;
  let notesShown = 0;
  if (kind.outcome === 'identified' && first.evaluatedSnapshot) {
    const snapshot = first.evaluatedSnapshot.pass;
    const rest = 'tag' in input ? await otherPasses(ctx, actor, base, first) : [];
    const passes = [passOf(first, step !== null), ...rest.map((ev) => passOf(ev, false))].filter(
      (p) => p !== null,
    );
    const head = holderOf(first);
    record = { holder: head.holder, passes, recent: head.recent.slice(0, IDENTIFY_RECENT_CAP) };
    if (mayReadNotes(actor, now) || actor.staff?.identify === true) {
      const read = await readNotes(
        ctx.env.DB,
        scanReadAuthority(actor, { now, read: HISTORY_READ, templateId: snapshot.templateId }),
        {
          passId: snapshot.id,
          templateId: snapshot.templateId,
          generation: snapshot.credentialGeneration,
          limit: PASS_NOTE_CAP,
        },
      );
      if (!read.authorized) throw await staleScanRead(ctx, actor);
      const items = read.rows.slice(0, IDENTIFY_NOTE_CAP).map((row) => noteOf(actor, row));
      notesShown = items.length;
      record.notes = { items, total: read.rows.length };
    }
  }
  const row = await recordIdentify(ctx, actor, {
    id: ctx.ids.ordered(now),
    at: now,
    outcome: kind.outcome,
    reason: kind.reason ?? null,
    passId: record ? (first.evaluatedSnapshot?.pass.id ?? null) : null,
    templateId: record ? (first.evaluatedSnapshot?.pass.templateId ?? null) : null,
    method,
    via,
    rollingStep: step,
    notesShown,
    recentShown: record?.recent.length ?? 0,
    idempotencyKey: base.idempotencyKey,
  });
  return {
    id: row.id,
    at: row.at,
    outcome: kind.outcome,
    ...(kind.reason ? { reason: kind.reason } : {}),
    ...(record ? { record } : {}),
  };
}
