import type { z } from 'zod';
import type { ScanRole } from '../../../shared/contracts/scan.ts';
import type {
  KioskStaffAdmitSchema,
  KioskViewSchema,
} from '../../../shared/contracts/scan-kiosk.ts';
import type { ScanReason } from '../../../shared/contracts/scan-reasons.ts';
import { LAST_REFUSAL_FRESH_MS } from '../../../shared/kiosk-refusal.ts';
import { AppError, ForbiddenError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import { recordAudit } from '../audit/service.ts';
import { act } from '../scan/act.ts';
import type { ActRequestInput } from '../scan/act-claim.ts';
import { commitPause } from '../scan/device-pause.ts';
import { deepFreeze } from '../scan/freeze.ts';
import type { ScanActor } from '../scan/guard.ts';
import { publishScan } from '../scan/live.ts';
import { ROLE_RANK } from '../scan/rules.ts';
import { capturingContext } from '../scan/scan-capture.ts';
import { cloneObservedScanActor } from '../scan/scanning-workspace-observation.ts';
import { spendHandles } from './handles.ts';
import { greetName } from './lookup.ts';
import { kioskSettingsOf, requireSelfCheckIn } from './lookup-gate.ts';
import { passRowsByIds } from './repo-lookup.ts';
import { lastRefusalOf } from './repo-staff-menu.ts';

type View = z.infer<typeof KioskViewSchema>;
type Body = z.infer<typeof KioskStaffAdmitSchema>;

/**
 * Admit anyway is for refusals the scan recorded as liftable. An entry rule (`checkIn` single or daily)
 * shares the reasons of a gate but the scan's own act refuses it whoever approves, so it is turned
 * away here, before any grant is touched.
 */
export const notOverridable = (): AppError =>
  new AppError('KIOSK_REFUSAL_NOT_OVERRIDABLE', 409, 'That cannot be let in. See the desk.');
const SEE_DESK: View = { screen: 'see_desk' };

/** The signed-in person, at or above the role the kiosk's own settings name; no settings fails closed. */
export function requireMenuRole(
  actor: ScanActor,
  which: 'kioskOverrideRole' | 'kioskExitRole',
): { staffId: string; scannerId: string } {
  const staff = actor.staff;
  const scanner = actor.scanner;
  if (!staff || !scanner) throw new ForbiddenError('Sign in with a PIN first.', 'STAFF_REQUIRED');
  const need: ScanRole = kioskSettingsOf(actor)?.[which] ?? 'manager';
  if (ROLE_RANK[staff.role] < ROLE_RANK[need])
    throw new ForbiddenError('A more senior person needs to do this.', 'KIOSK_NOT_ALLOWED');
  return { staffId: staff.id, scannerId: scanner.id };
}

/** The scan's own act as the signed-in person: whether it let the pass in, and the reason when it did not. */
export async function admitPass(
  ctx: ServiceContext,
  actor: ScanActor,
  passId: string,
  overrideOf?: string,
  onWin?: ActRequestInput['onWin'],
  onWinTables?: ActRequestInput['onWinTables'],
  gateConds?: ActRequestInput['gateConds'],
): Promise<{ ok: boolean; reason: ScanReason | null }> {
  const scoped = capturingContext(ctx);
  const frozen = deepFreeze(cloneObservedScanActor(actor));
  const { outcome, evaluatedSnapshot, credentialContext } = await act(scoped, frozen, {
    idempotencyKey: ctx.ids.id(),
    input: { passId, method: 'nfc' },
    clientTs: ctx.clock.now(),
    actionId: 'auto',
    ...(overrideOf ? { overrideOf } : {}),
    ...(onWin ? { onWin } : {}),
    ...(onWinTables ? { onWinTables } : {}),
    ...(gateConds ? { gateConds } : {}),
  });
  if (!outcome.replay)
    publishScan(scoped, frozen, outcome, evaluatedSnapshot, credentialContext, 'nfc', false, false);
  return { ok: outcome.kind === 'ok', reason: outcome.reason };
}

/** Admit anyway (the last refusal) or Check someone in (`staff` handles), as the signed-in person. */
export async function kioskStaffAdmit(
  ctx: ServiceContext,
  actor: ScanActor,
  body: Body,
): Promise<View> {
  if (!actor.staff || !actor.scanner)
    throw new ForbiddenError('Sign in with a PIN first.', 'STAFF_REQUIRED');
  await requireSelfCheckIn(ctx, actor);
  const staffId = actor.staff.id;
  const scannerId = actor.scanner.id;
  let passIds: string[];
  let overrideOf: string | undefined;
  if ('lastRefusal' in body) {
    requireMenuRole(actor, 'kioskOverrideRole');
    const refusal = await lastRefusalOf(
      ctx.env.DB,
      actor.orgId,
      actor.mode,
      scannerId,
      ctx.clock.now() - LAST_REFUSAL_FRESH_MS,
    );
    if (!refusal)
      throw new AppError('KIOSK_NO_REFUSAL', 409, 'There is nothing to let in. Scan again.');
    if (!refusal.overridable) throw notOverridable();
    passIds = [refusal.passId];
    overrideOf = refusal.id;
  } else {
    const used = await spendHandles(ctx, actor, body.handles, ['staff']);
    if (!used) throw new AppError('KIOSK_HANDLE_STALE', 409, 'That search ran out. Search again.');
    passIds = used.map((u) => u.passId);
  }
  const audit = (admitted: number) => ({
    orgId: actor.orgId,
    actorType: 'scanner' as const,
    actorId: scannerId,
    action: 'scan.kiosk.admit',
    targetType: 'scanner',
    targetId: scannerId,
    detail: {
      scannerId,
      staffId,
      via: overrideOf ? 'last_refusal' : 'check_in',
      passes: passIds.length,
      admitted,
    },
  });
  // Admit anyway writes its audit row in the scan's own commit, only if that scan won.
  const inCommit: ActRequestInput['onWin'] = overrideOf
    ? (g, _scanId, won) => {
        grantedAudit(g, ctx, audit(1), won);
      }
    : undefined;
  const done: string[] = [];
  for (const passId of passIds)
    if ((await admitPass(ctx, actor, passId, overrideOf, inCommit)).ok) done.push(passId);
  if (!inCommit || done.length === 0) await recordAudit(ctx, audit(done.length));
  const first = done[0];
  if (!first) return SEE_DESK;
  const [pass] = await passRowsByIds(ctx.env.DB, actor.orgId, actor.mode, [first]);
  const view: View = { screen: 'welcome', ...(pass ? { greet: greetName(pass) } : {}) };
  return done.length === passIds.length ? view : { ...view, screen: 'partial' };
}

/** Pause or resume this kiosk from its own staff menu; the person must be at the exit role. */
export async function kioskStaffPause(
  ctx: ServiceContext,
  actor: ScanActor,
  paused: boolean,
): Promise<{ paused: boolean }> {
  const { scannerId } = requireMenuRole(actor, 'kioskExitRole');
  const done = await commitPause(
    ctx,
    actor,
    { id: scannerId },
    paused,
    { via: 'kiosk_menu' },
    true,
  );
  return { paused: done.paused };
}
