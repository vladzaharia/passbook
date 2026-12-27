import type { z } from 'zod';
import type { KioskConfirmSchema, KioskViewSchema } from '../../../shared/contracts/scan-kiosk.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { deepFreeze } from '../scan/freeze.ts';
import { actGroup } from '../scan/group.ts';
import type { ScanActor } from '../scan/guard.ts';
import { publishScan } from '../scan/live.ts';
import { helpById } from '../scan/repo-help.ts';
import { hasProtectedMember } from '../scan/repo-profile-checks.ts';
import type { ScanVia } from '../scan/repo-scans.ts';
import { capturingContext } from '../scan/scan-capture.ts';
import { cloneObservedScanActor } from '../scan/scanning-workspace-observation.ts';
import { cancelAdmitOnAct, spendHandles } from './handles.ts';
import { notifyHost } from './host-notice.ts';
import { greetName } from './lookup.ts';
import { withFloor } from './lookup-floor.ts';
import {
  confirmOffered,
  kioskSettingsOf,
  requireInOut,
  requireSelfCheckIn,
} from './lookup-gate.ts';
import type { HandlePurpose, UsedHandle } from './repo-handles.ts';
import { passRowsByIds } from './repo-lookup.ts';

type View = z.infer<typeof KioskViewSchema>;
type Body = z.infer<typeof KioskConfirmSchema>;

/** Handles a kiosk may confirm; `staff` handles are accepted only by the staff admit. */
const CONFIRMABLE: readonly HandlePurpose[] = ['find', 'leave', 'code', 'group', 'admit'];
const SEE_DESK: View = { screen: 'see_desk' };

/** The path a confirmed handle came by, for `scans.via`. */
const VIA: Record<HandlePurpose, ScanVia> = {
  find: 'kiosk_find',
  leave: 'kiosk_leave',
  code: 'kiosk_code',
  group: 'kiosk_group',
  staff: 'kiosk_staff',
  admit: 'kiosk_scan',
};

/** The scan's own act, once per pass, as at a door: the kiosk learns whether it worked and nothing else. */
export async function actFor(
  ctx: ServiceContext,
  actor: ScanActor,
  passId: string,
  out: boolean,
  via: ScanVia,
  redeem?: { requestId: string; overrideOf: string },
): Promise<boolean> {
  if (await hasProtectedMember(ctx.env.DB, actor, [passId])) return false;
  const scoped = capturingContext(ctx);
  const frozen = deepFreeze(cloneObservedScanActor(actor));
  const { outcome, evaluatedSnapshot, credentialContext } = await actGroup(scoped, frozen, {
    idempotencyKey: ctx.ids.id(),
    input: { passId, method: 'nfc' },
    clientTs: ctx.clock.now(),
    actionId: 'auto',
    via,
    ...(redeem ? { redeem: redeem.requestId, overrideOf: redeem.overrideOf } : {}),
    ...(out ? { direction: 'out' as const } : {}),
  });
  if (!outcome.replay)
    publishScan(scoped, frozen, outcome, evaluatedSnapshot, credentialContext, 'nfc', false, false);
  return outcome.kind === 'ok';
}

function approvalHolds(used: readonly UsedHandle[], body: Body): boolean {
  const admits = used.filter((u) => u.purpose === 'admit');
  if (admits.length === 0) return true;
  return admits.every(
    (u) => u.helpRequestId !== null && u.helpRequestId === body.approval?.requestId,
  );
}

/** A guest-code arrival tells the pass's host; the answer is whether a mail was queued, never a reason. */
async function tellHosts(
  ctx: ServiceContext,
  actor: ScanActor,
  used: readonly UsedHandle[],
  done: readonly string[],
): Promise<boolean | undefined> {
  const scannerId = actor.scanner?.id;
  if (!scannerId) return undefined;
  let told: boolean | undefined;
  for (const u of used) {
    if (u.purpose !== 'code' || !done.includes(u.passId)) continue;
    try {
      const sent = await notifyHost(ctx, {
        orgId: actor.orgId,
        mode: actor.mode,
        passId: u.passId,
        scannerId,
      });
      if (sent) told = (told ?? false) || sent.notified;
    } catch {
      // The check-in stands; a failed notice is not the guest's to see.
      ctx.log.error('kiosk.host_notice.failed', { orgId: actor.orgId, code: 'KIOSK_HOST_NOTICE' });
    }
  }
  return told;
}

/** Confirm the people a guest chose: spends the handles, runs the act, answers a view with no reasons. */
export function kioskConfirm(ctx: ServiceContext, actor: ScanActor, body: Body): Promise<View> {
  return withFloor(ctx, async () => {
    await requireSelfCheckIn(ctx, actor);
    const used = await spendHandles(ctx, actor, body.handles, CONFIRMABLE);
    if (!used) {
      await cancelAdmitOnAct(ctx, actor);
      return SEE_DESK;
    }
    // An admit redeems alone: one handle, its own request, spent by the act that carries the grant (K-D18).
    if (
      await hasProtectedMember(
        ctx.env.DB,
        actor,
        used.map((u) => u.passId),
      )
    ) {
      await cancelAdmitOnAct(ctx, actor);
      return SEE_DESK;
    }
    const admit = used.find((u) => u.purpose === 'admit');
    await cancelAdmitOnAct(ctx, actor, admit?.helpRequestId ?? null);
    if (!approvalHolds(used, body) || (admit && used.length !== 1)) return SEE_DESK;
    const leaving = used.some((u) => u.purpose === 'leave');
    // One direction per confirm: a leave handle beside a find handle is not a request this kiosk makes.
    if (leaving && used.some((u) => u.purpose !== 'leave')) return SEE_DESK;
    if (used.some((u) => u.purpose === 'find' || u.purpose === 'leave')) {
      if (!confirmOffered(kioskSettingsOf(actor), leaving)) return SEE_DESK;
      if (leaving) await requireInOut(ctx, actor);
    }
    if (used.some((u) => u.purpose === 'code') && !kioskSettingsOf(actor)?.entries.code)
      return SEE_DESK;
    const passes = await passRowsByIds(
      ctx.env.DB,
      actor.orgId,
      actor.mode,
      used.map((u) => u.passId),
    );
    // The grant's own request names the held scan to override; the act's hash and fences re-prove it.
    const held = admit?.helpRequestId
      ? await helpById(ctx.env.DB, actor.orgId, actor.mode, admit.helpRequestId)
      : null;
    if (admit && (!held?.scan_id || held.requester_scanner_id !== actor.scanner?.id))
      return SEE_DESK;
    const done: string[] = [];
    for (const u of used) {
      const redeem =
        u.purpose === 'admit' && held?.scan_id
          ? { requestId: held.id, overrideOf: held.scan_id }
          : undefined;
      if (await actFor(ctx, actor, u.passId, leaving, VIA[u.purpose], redeem)) done.push(u.passId);
    }
    const greeted = passes.find((p) => p.id === done[0]);
    if (!greeted) return SEE_DESK;
    const told = await tellHosts(ctx, actor, used, done);
    const view: View = {
      screen: leaving ? 'goodbye' : 'welcome',
      greet: greetName(greeted),
      ...(told === undefined ? {} : { hostNotified: told }),
    };
    return done.length === used.length ? view : { ...view, screen: 'partial' };
  });
}
