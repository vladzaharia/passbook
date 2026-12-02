import type { z } from 'zod';
import { ScannerStatusChangedDataSchema } from '../../../shared/contracts/scan-help-events.ts';
import type { ScanDevicePauseSchema } from '../../../shared/contracts/scan-session.ts';
import { isKioskRole } from '../../../shared/scan-roles.ts';
import { grant } from '../../platform/authority.ts';
import { exactlyOne } from '../../platform/authority-checks.ts';
import { maxNow } from '../../platform/authority-expr.ts';
import { AppError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { scopeSessionId } from './actor.ts';
import { type PinDecision, requireDecisionPin } from './approval-pin.ts';
import { scanActorChecks } from './authority-checks.ts';
import { policyActor } from './dto.ts';
import type { ScanActor } from './guard.ts';
import { responderOf } from './help-claim.ts';
import { scanHub } from './live.ts';
import { inActorSession } from './remote-undo.ts';
import { adminGrant, audited } from './repo-admin-grant.ts';
import { getScanner, scannerEpochsOf } from './repo-device.ts';
import { pausedAtOf } from './repo-device-pause.ts';
import { scanPolicy } from './rules.ts';

const PURPOSE = 'org_mode.scan.device.pause';
const CODES = {
  config: 'SCAN_DEVICE_CHANGED',
  lineage: 'SCAN_DEVICE_CHANGED',
  staff: 'SCAN_STAFF_CHANGED',
} as const;

export type DevicePauseResult = z.infer<typeof ScanDevicePauseSchema>;

/**
 * The internal record of `scanner.status_changed` (kiosks only in v1). The webhook mapping needs
 * billing X5's nullable `pass` on the event feed, so it is SD3b's: this validates the payload SD3b
 * will carry and logs it, and the audit row of the change holds the same status.
 */
function emitStatusChanged(
  ctx: ServiceContext,
  input: { orgId: string; scannerId: string; sessionId: string; status: 'paused' | 'resumed' },
): void {
  const data = ScannerStatusChangedDataSchema.parse({ ...input, deviceRole: 'kiosk' });
  ctx.log.info('scan.scanner.status_changed', { orgId: input.orgId, code: data.status });
}

/**
 * `POST /scan/devices/{id}/pause` and `/resume` (D26): a Manager on a Staff device, or an admin joined to
 * one, against a kiosk of the same session. A staffed scanner is REACH_FORBIDDEN. Repeating the state is a no-op.
 */
export async function setDevicePaused(
  ctx: ServiceContext,
  actor: ScanActor,
  targetId: string,
  paused: boolean,
  pin?: string,
): Promise<DevicePauseResult> {
  const device = actor.scanner;
  if (!device) throw new AppError('STAFF_NOT_BOUND', 403, 'Sign in first.');
  responderOf(actor);
  const target = await getScanner(ctx.env.DB, targetId);
  if (!target || target.orgId !== actor.orgId || target.mode !== actor.mode || target.revokedAt)
    throw new NotFoundError('Device not found.', 'SCANNER_NOT_FOUND');
  const sameSession = target.id !== device.id && (await inActorSession(ctx, actor, target.id));
  if (!sameSession) throw new NotFoundError('Device not found.', 'SCANNER_NOT_FOUND');
  const targetKiosk = isKioskRole(target.deviceRole);
  if (!scanPolicy(policyActor(actor), { kind: 'kiosk_pause', sameSession, targetKiosk }).allow)
    throw new AppError(
      'REACH_FORBIDDEN',
      403,
      targetKiosk ? 'Only a manager can pause a kiosk.' : 'Only a kiosk can be paused from here.',
    );
  const action = paused ? 'kiosk_pause' : 'kiosk_resume';
  const decided = await requireDecisionPin(ctx, actor, action, pin);
  return commitPause(ctx, actor, target, paused, decided);
}

/** The commit of a pause or resume, shared with a kiosk's own staff menu (`self`: the device pauses itself). */
export async function commitPause(
  ctx: ServiceContext,
  actor: ScanActor,
  target: { id: string },
  paused: boolean,
  decided: PinDecision | { via: 'kiosk_menu' },
  self = false,
): Promise<DevicePauseResult> {
  const device = actor.scanner;
  if (!device) throw new AppError('STAFF_NOT_BOUND', 403, 'Sign in first.');
  const current = await pausedAtOf(ctx.env.DB, actor.orgId, actor.mode, target.id);
  const now = ctx.clock.now();
  if ((current !== null) === paused) return { scannerId: target.id, paused, at: current ?? now };
  const status = paused ? 'paused' : 'resumed';
  const sessionId = scopeSessionId(actor) ?? '';
  const checks = [
    exactlyOne('scanners', { id: target.id, paused_at: current, revoked_at: null }),
    // The device pausing itself is checked as any scan write: its binding and session at commit.
    ...(self
      ? scanActorChecks(actor, { now })
      : [exactlyOne('scanning_devices', { scanner_id: target.id, session_id: sessionId })]),
  ];
  const g =
    actor.principal === 'admin' && actor.tenantAuthority
      ? adminGrant(
          ctx,
          PURPOSE,
          actor.actor.id,
          actor.tenantAuthority as TenantPassWrite,
          actor.orgId,
          checks,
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
          checks,
          target: target.id,
          codes: CODES,
        });
  g.update('scanners', {
    set: {
      paused_at: paused ? now : null,
      paused_by: paused ? (actor.staff ? actor.staff.role : 'admin') : null,
      updated_at: maxNow(now),
    },
    where: { id: target.id, paused_at: current },
    returning: ['id'],
  });
  g.add(
    audited(g, ctx, {
      orgId: actor.orgId,
      actorType: actor.actor.type,
      actorId: actor.actor.id,
      action: `scan.device.${paused ? 'pause' : 'resume'}`,
      targetType: 'scanner',
      targetId: target.id,
      detail: {
        actorScannerId: device.id,
        actorStaffId: actor.staff?.id ?? null,
        targetScannerId: target.id,
        status,
        ...decided,
      },
    }),
  );
  try {
    await g.commit();
  } catch (error) {
    // A second manager got there first: if the state is what was asked for, this is the no-op.
    if (!(error instanceof AppError) || error.code !== CODES.config) throw error;
    const now2 = await pausedAtOf(ctx.env.DB, actor.orgId, actor.mode, target.id);
    if ((now2 !== null) !== paused) throw error;
    return { scannerId: target.id, paused, at: now2 ?? now };
  }
  // A device paired outside a scanning session has no room to tell.
  if (sessionId)
    emitStatusChanged(ctx, { orgId: actor.orgId, scannerId: target.id, sessionId, status });
  try {
    await scanHub(ctx, actor.orgId, actor.mode).toDevice(
      { orgId: actor.orgId, mode: actor.mode, scannerId: target.id, now },
      { paused },
      false,
    );
  } catch {
    ctx.log.warn('scan.pause.ring_failed', { orgId: actor.orgId, code: 'SCAN_PAUSE_RING_FAILED' });
  }
  return { scannerId: target.id, paused, at: now };
}
