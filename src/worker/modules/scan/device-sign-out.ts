import { grant } from '../../platform/authority.ts';
import { exactlyOne } from '../../platform/authority-checks.ts';
import { maxNow } from '../../platform/authority-expr.ts';
import { AppError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { requireDecisionPin } from './approval-pin.ts';
import { policyActor } from './dto.ts';
import type { ScanActor } from './guard.ts';
import { responderOf } from './help-claim.ts';
import { scanHub } from './live.ts';
import { RACE_STAFF_UNBIND } from './race-tags.ts';
import { inActorSession } from './remote-undo.ts';
import { adminActorOf, adminGrant, audited } from './repo-admin-grant.ts';
import { getScanner, scannerEpochsOf } from './repo-device.ts';
import { releaseClaims } from './repo-help-transition.ts';
import { deleteSubscription } from './repo-push.ts';
import { scanPolicy } from './rules.ts';
import { CLEAR_BADGE_BINDING } from './staff-binding-clear.ts';

const PURPOSE = 'org_mode.scan.staff.remote_sign_out';
const CODES = { config: 'SCAN_STAFF_CHANGED', lineage: 'SCAN_STAFF_CHANGED' } as const;

export interface DeviceSignOutResult {
  scannerId: string;
  endedAt: number;
  claimsReopened: number;
}

interface Target {
  id: string;
  orgId: string;
  mode: string;
  staffId: string;
  staffSince: number | null;
}

/** The target's binding, read in the caller's org and mode. A scanner of anywhere else is not found. */
async function bound(
  ctx: ServiceContext,
  orgId: string,
  mode: string,
  id: string,
): Promise<Target> {
  const row = await getScanner(ctx.env.DB, id);
  if (!row || row.orgId !== orgId || row.mode !== mode || row.revokedAt !== null)
    throw new NotFoundError('Device not found.', 'SCANNER_NOT_FOUND');
  if (row.staffId === null)
    throw new AppError('STAFF_NOT_BOUND', 403, 'Nobody is signed in on that device.');
  return { id: row.id, orgId, mode, staffId: row.staffId, staffSince: row.staffSince };
}

const firstName = (name: string): string => name.trim().split(/\s+/)[0] ?? name;

/**
 * The write both sign-out routes share (D28): end the binding, store who ended it, audit it, in one
 * grant. No epoch moves and no grant is voided. Then the target is told, and only the target.
 */
async function end(
  ctx: ServiceContext,
  g: ReturnType<typeof grant>,
  target: Target,
  by: { name: string; audit: Parameters<typeof audited>[2] },
): Promise<DeviceSignOutResult> {
  const now = ctx.clock.now();
  g.update('scanners', {
    tag: RACE_STAFF_UNBIND,
    set: {
      staff_id: null,
      staff_since: null,
      staff_seen_at: null,
      staff_confirmed_at: null,
      staff_until: null,
      ...CLEAR_BADGE_BINDING,
      staff_ended_by: by.name,
      staff_ended_at: now,
      updated_at: maxNow(now),
    },
    where: { id: target.id, staff_id: target.staffId },
    returning: ['id'],
  });
  g.add(audited(g, ctx, by.audit));
  await g.commit();
  const claimsReopened = await releaseClaims(ctx.env.DB, {
    orgId: target.orgId,
    scannerId: target.id,
    staffId: target.staffId,
  });
  await deleteSubscription(ctx.env.DB, target.orgId, target.id, target.staffId);
  try {
    await scanHub(ctx, target.orgId, target.mode).toDevice(
      { orgId: target.orgId, mode: target.mode as 'live' | 'test', scannerId: target.id, now },
      { staff: 'signed_out' },
      false,
    );
  } catch {
    ctx.log.warn('scan.sign_out.ring_failed', {
      orgId: target.orgId,
      code: 'SCAN_SIGN_OUT_RING_FAILED',
    });
  }
  ctx.log.info('scan.device.signed_out', { orgId: target.orgId, code: 'REMOTE_SIGN_OUT' });
  return { scannerId: target.id, endedAt: now, claimsReopened };
}

const detail = (actorScannerId: string | null, actorStaffId: string | null, t: Target) => ({
  actorScannerId,
  actorStaffId,
  targetScannerId: t.id,
  targetStaffId: t.staffId,
});

/** `POST /scan/devices/{id}/sign-out`: a Manager on a Staff device, against a bound device of its own session. */
export async function signOutDevice(
  ctx: ServiceContext,
  actor: ScanActor,
  targetId: string,
  pin?: string,
): Promise<DeviceSignOutResult> {
  const who = responderOf(actor);
  const device = actor.scanner;
  if (!device) throw new AppError('STAFF_NOT_BOUND', 403, 'Sign in first.');
  const target = await bound(ctx, actor.orgId, actor.mode, targetId);
  const sameSession = target.id !== device.id && (await inActorSession(ctx, actor, target.id));
  if (!sameSession) throw new NotFoundError('Device not found.', 'SCANNER_NOT_FOUND');
  if (!scanPolicy(policyActor(actor), { kind: 'remote_sign_out', sameSession }).allow)
    throw new AppError('REACH_FORBIDDEN', 403, 'Only a manager can sign someone out.');
  const decision = await requireDecisionPin(ctx, actor, 'remote_sign_out', pin);
  const audit = {
    orgId: actor.orgId,
    actorType: actor.actor.type,
    actorId: actor.actor.id,
    action: 'scan.device.sign_out',
    targetType: 'scanner',
    targetId: target.id,
    detail: { ...detail(device.id, who.staffId, target), ...decision },
  };
  const name = actor.staff ? firstName(actor.staff.name) : 'An admin';
  const g =
    actor.principal === 'admin' && actor.tenantAuthority
      ? adminGrant(
          ctx,
          PURPOSE,
          actor.actor.id,
          actor.tenantAuthority as TenantPassWrite,
          actor.orgId,
          [exactlyOne('scanners', { id: target.id, staff_id: target.staffId })],
          CODES,
          target.id,
        )
      : grant(ctx, {
          purpose: PURPOSE,
          principal: {
            kind: 'scanner',
            scannerId: device.id,
            credentialEpoch: scannerEpochsOf(device).credential,
          },
          checks: [exactlyOne('scanners', { id: target.id, staff_id: target.staffId })],
          target: target.id,
          codes: CODES,
        });
  return end(ctx, g, target, { name, audit });
}

/** `POST /scanners/{id}/sign-out` (admin web): the same write, with no session or role test beyond the admin's own authority. */
export async function signOutScanner(
  ctx: ServiceContext,
  userId: string,
  name: string,
  id: string,
  authority: TenantPassWrite,
  orgId: string,
  mode: string,
): Promise<DeviceSignOutResult> {
  const target = await bound(ctx, orgId, mode, id);
  const g = adminGrant(
    ctx,
    PURPOSE,
    userId,
    authority,
    orgId,
    [exactlyOne('scanners', { id, staff_id: target.staffId })],
    CODES,
    id,
  );
  return end(ctx, g, target, {
    name: firstName(name),
    audit: {
      orgId,
      ...adminActorOf(authority, userId),
      action: 'scan.device.sign_out',
      targetType: 'scanner',
      targetId: id,
      detail: detail(null, null, target),
    },
  });
}
