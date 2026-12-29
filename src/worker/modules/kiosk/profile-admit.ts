import type { KioskDeskAdmit } from '../../../shared/contracts/scan-kiosk-profile-admit.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { act } from '../scan/act.ts';
import type { ScanActor } from '../scan/actor.ts';
import { deepFreeze } from '../scan/freeze.ts';
import { publishScan } from '../scan/live.ts';
import { declined } from '../scan/profile-approval.ts';
import { capturingContext } from '../scan/scan-capture.ts';
import { cloneObservedScanActor } from '../scan/scanning-workspace-observation.ts';
import { kioskSettingsOf, requireSelfCheckIn } from './lookup-gate.ts';
import { kioskDeskCase } from './profile-desk-case.ts';

/** The attended action ends before staff sign out. The public journey receives only the band. */
export async function admitKioskDesk(ctx: ServiceContext, actor: ScanActor, input: KioskDeskAdmit) {
  await requireSelfCheckIn(ctx, actor);
  const settings = kioskSettingsOf(actor);
  if (!settings?.entries.pass || settings.direction === 'out') throw declined();
  const review = await kioskDeskCase(ctx, actor, input.caseId, 'resolved');
  const { attempt } = review.handoff;
  if (attempt.operationKey !== input.idempotencyKey) throw declined();
  const scoped = capturingContext(ctx);
  const attended = deepFreeze(
    cloneObservedScanActor({ ...actor, settings: { ...actor.settings, direction: 'in' } }),
  );
  const result = await act(scoped, attended, {
    input: { passId: attempt.passId, method: 'nfc' },
    actionId: attempt.actionId,
    direction: 'in',
    via: 'kiosk_scan',
    clientTs: ctx.clock.now(),
    idempotencyKey: attempt.operationKey,
    continuation: input.continuation,
    kioskDesk: { ...review, caseId: input.caseId },
  }).catch((error: unknown) => {
    if (error instanceof AppError && error.code === 'SCAN_PASS_CHANGED') return null;
    throw error;
  });
  if (!result) return { screen: 'see_desk' } as const;
  const { outcome, evaluatedSnapshot, credentialContext } = result;
  if (!outcome.replay)
    publishScan(scoped, attended, outcome, evaluatedSnapshot, credentialContext, 'nfc');
  if (outcome.kind !== 'ok' || !outcome.scanId || outcome.checkIn?.direction === 'out')
    return { screen: 'see_desk' } as const;
  return { screen: 'welcome', card: { band: 'in' } } as const;
}
