import type { z } from 'zod';
import type { ScanOutcome } from '../../../shared/contracts/scan.ts';
import { type KioskView, KioskViewSchema } from '../../../shared/contracts/scan-kiosk.ts';
import type { KioskScanSchema } from '../../../shared/contracts/scan-kiosk-api.ts';
import { AppError, RateLimitedError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { act } from '../scan/act.ts';
import { classifyBadgeCode } from '../scan/badge-classify.ts';
import { deepFreeze } from '../scan/freeze.ts';
import type { ScanActor } from '../scan/guard.ts';
import { publishScan } from '../scan/live.ts';
import { declined } from '../scan/profile-approval.ts';
import { capturingContext } from '../scan/scan-capture.ts';
import { cloneObservedScanActor } from '../scan/scanning-workspace-observation.ts';
import { limitBadgeReads } from '../scan/staff-badge-refusals.ts';
import { issueApproval } from './approve.ts';
import { badgeReadOf } from './approve-checks.ts';
import { cancelAdmitOnAct } from './handles.ts';
import { kioskSettingsOf, requireInOut, requireSelfCheckIn } from './lookup-gate.ts';
import { passRowOfScan } from './repo-lookup.ts';
import { kioskViewOf } from './view.ts';

type Body = z.infer<typeof KioskScanSchema>;

/** What the door recorded decides the screen; the setting only stands in when the outcome names no direction. */
const leftOf = (outcome: ScanOutcome, fallback: boolean): boolean =>
  outcome.kind === 'ok' && outcome.checkIn ? outcome.checkIn.direction === 'out' : fallback;

/**
 * A guest scans their own pass at the kiosk. It runs the door's act as the device, with no staff role
 * (K-D4), and answers a `KioskView` only. The guest's `scanId` is the idempotency key, so a retry
 * returns the first answer without a second write.
 */
export async function kioskScan(
  ctx: ServiceContext,
  actor: ScanActor,
  body: Body,
): Promise<KioskView> {
  await requireSelfCheckIn(ctx, actor);
  await cancelAdmitOnAct(ctx, actor);
  const settings = kioskSettingsOf(actor);
  if (!settings?.entries.pass) return { screen: 'see_desk' };
  if (settings.direction !== 'in') await requireInOut(ctx, actor);
  // On see-desk a badge is never a guest's act: it approves the refused read. A guest pass scans as usual.
  const read = badgeReadOf(body);
  if (body.approves && actor.scanner) {
    // Every read that names a refusal counts, badge or not, so the answer is no cheap test of a code.
    try {
      await limitBadgeReads(ctx, actor.scanner.id);
    } catch (error) {
      if (error instanceof RateLimitedError) return { screen: 'see_desk', staffNote: 'locked' };
      throw error;
    }
    if (await classifyBadgeCode(ctx, actor, read.code, read.method))
      return KioskViewSchema.parse(await issueApproval(ctx, actor, read, body.approves));
  }
  // The kiosk contract calls a keyboard-wedge reader `hid`; the scan pipeline calls it `wedge`.
  const method = body.method === 'hid' ? 'wedge' : body.method;
  const out = settings.direction === 'out';
  const scoped = capturingContext(ctx);
  // Act reads the top-level direction; the kiosk keeps its own, so a Lobby set to out or both lends it.
  const frozen = deepFreeze(
    cloneObservedScanActor({
      ...actor,
      settings: { ...actor.settings, direction: settings.direction },
    }),
  );
  const result = await act(scoped, frozen, {
    idempotencyKey: body.scanId ?? ctx.ids.id(),
    input: { code: body.code, method },
    clientTs: ctx.clock.now(),
    actionId: 'auto',
    via: 'kiosk_scan',
    ...(out ? { direction: 'out' as const } : {}),
  }).catch((error) => {
    if (error instanceof AppError && error.code === 'SCAN_PASS_CHANGED') {
      // The ordinary grant stopped before creating a scan. Only a private preflight can distinguish a changed pass.
      if (
        actor.mode === 'test' &&
        actor.scanningSession &&
        body.scanId &&
        !body.approves &&
        !actor.scanner?.staffId &&
        !out &&
        body.method !== 'nfc'
      )
        throw declined();
      return null;
    }
    throw error;
  });
  if (!result) return { screen: 'see_desk' };
  const { outcome, evaluatedSnapshot, credentialContext } = result;
  if (!outcome.replay)
    publishScan(
      scoped,
      frozen,
      outcome,
      evaluatedSnapshot,
      credentialContext,
      body.method,
      false,
      true,
    );
  const pass =
    outcome.kind === 'ok' && outcome.scanId
      ? await passRowOfScan(ctx.env.DB, actor.orgId, actor.mode, outcome.scanId)
      : null;
  const view = kioskViewOf(outcome, pass, leftOf(outcome, out));
  if (
    actor.mode === 'test' &&
    body.scanId &&
    !body.approves &&
    !outcome.replay &&
    outcome.receiptOffer &&
    outcome.receiptLocator &&
    view.screen === 'welcome'
  ) {
    view.receiptOffer = true;
    view.receiptLocator = outcome.receiptLocator;
  }
  return KioskViewSchema.parse(view);
}
