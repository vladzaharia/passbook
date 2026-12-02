import type { z } from 'zod';
import type { ScanRole } from '../../../shared/contracts/scan.ts';
import type {
  KioskStaffAdmitSchema,
  KioskViewSchema,
} from '../../../shared/contracts/scan-kiosk.ts';
import { AppError, ForbiddenError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { recordAudit } from '../audit/service.ts';
import { act } from '../scan/act.ts';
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

/** A refusal older than this is not "the last one": the guest has gone. */
export const LAST_REFUSAL_FRESH_MS = 120_000;
/** Admit anyway is for soft refusals only; anything else stays refused. */
const SOFT_REASONS = new Set(['capacity_full', 'already_done', 'still_inside', 'outside_hours']);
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

/** The scan's own act as the signed-in person; true when it let the pass in. */
async function admitPass(
  ctx: ServiceContext,
  actor: ScanActor,
  passId: string,
  overrideOf?: string,
): Promise<boolean> {
  const scoped = capturingContext(ctx);
  const frozen = deepFreeze(cloneObservedScanActor(actor));
  const { outcome, evaluatedSnapshot, credentialContext } = await act(scoped, frozen, {
    idempotencyKey: ctx.ids.id(),
    input: { passId, method: 'nfc' },
    clientTs: ctx.clock.now(),
    actionId: 'auto',
    ...(overrideOf ? { overrideOf } : {}),
  });
  if (!outcome.replay)
    publishScan(scoped, frozen, outcome, evaluatedSnapshot, credentialContext, 'nfc', false, false);
  return outcome.kind === 'ok';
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
    if (!refusal || !SOFT_REASONS.has(refusal.reason))
      throw new AppError('KIOSK_NO_REFUSAL', 409, 'There is nothing to let in. Scan again.');
    passIds = [refusal.passId];
    overrideOf = refusal.id;
  } else {
    const used = await spendHandles(ctx, actor, body.handles, ['staff']);
    if (!used) throw new AppError('KIOSK_HANDLE_STALE', 409, 'That search ran out. Search again.');
    passIds = used.map((u) => u.passId);
  }
  const done: string[] = [];
  for (const passId of passIds)
    if (await admitPass(ctx, actor, passId, overrideOf)) done.push(passId);
  await recordAudit(ctx, {
    orgId: actor.orgId,
    actorType: 'scanner',
    actorId: scannerId,
    action: 'scan.kiosk.admit',
    targetType: 'scanner',
    targetId: scannerId,
    detail: {
      scannerId,
      staffId,
      via: overrideOf ? 'last_refusal' : 'check_in',
      passes: passIds.length,
      admitted: done.length,
    },
  });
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
    { pinMode: 'shared', pinEntered: false },
    true,
  );
  return { paused: done.paused };
}
