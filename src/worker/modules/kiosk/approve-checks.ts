import type { z } from 'zod';
import type { KioskViewSchema } from '../../../shared/contracts/scan-kiosk.ts';
import { AppError, ForbiddenError, RateLimitedError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { resolveBadgeRead } from '../scan/badge-resolve.ts';
import type { ScanActor } from '../scan/guard.ts';
import type { ScannerRow } from '../scan/repo-device.ts';
import { getStaff, type ScanStaffRow } from '../scan/repo-staff.ts';
import { ROLE_RANK } from '../scan/rules.ts';
import { notAccepted } from '../scan/staff-badge-refusals.ts';
import { checkSignInFence } from '../scan/staff-sign-in-fence.ts';
import { readBadgePolicy } from '../settings/badge-settings.ts';
import { kioskSettingsOf } from './lookup-gate.ts';

/** The kiosk's own device row; a request with none is not a kiosk call. */
export function scannerOf(actor: ScanActor): ScannerRow {
  if (!actor.scanner) throw new ForbiddenError('A kiosk does this.', 'KIOSK_NOT_ALLOWED');
  return actor.scanner;
}

/**
 * The person a badge names, checked now: still enabled, allowed on this device, at or above the role
 * the kiosk's settings name for an override. Every miss is the one `BADGE_NOT_ACCEPTED`.
 */
export async function approverOf(
  ctx: ServiceContext,
  actor: ScanActor,
  scanner: ScannerRow,
  staffId: string,
): Promise<ScanStaffRow> {
  const staff = await getStaff(ctx.env.DB, actor.orgId, staffId);
  if (!staff || staff.disabledAt !== null) throw notAccepted();
  try {
    await checkSignInFence(ctx, scanner, staff);
  } catch {
    // The fence audits and logs its own refusal; the screen learns nothing of it.
    throw notAccepted();
  }
  const need = kioskSettingsOf(actor)?.kioskOverrideRole ?? 'manager';
  if (ROLE_RANK[staff.role] < ROLE_RANK[need]) throw notAccepted();
  return staff;
}

type Note = NonNullable<z.infer<typeof KioskViewSchema>['staffNote']>;

/** What a refused read tells the screen: `locked` when a cap or switch ended it, `not_accepted` for the person or badge, null for anything else. */
export function noteOf(error: unknown): Note | null {
  if (error instanceof RateLimitedError) return 'locked';
  if (!(error instanceof AppError)) return null;
  if (['KIOSK_APPROVAL_CAPPED', 'KIOSK_PIN_LOCKED', 'KIOSK_STAFF_SIGN_IN_OFF'].includes(error.code))
    return 'locked';
  return error.code === 'BADGE_NOT_ACCEPTED' ? 'not_accepted' : null;
}

export interface KioskBadgeRead {
  code: string;
  method: 'camera' | 'wedge' | 'nfc';
}

/** The kiosk contract calls a keyboard-wedge reader `hid`; a badge read calls it `wedge`. */
export const badgeReadOf = (body: {
  code: string;
  method: 'camera' | 'hid' | 'nfc';
}): KioskBadgeRead => ({
  code: body.code,
  method: body.method === 'hid' ? 'wedge' : body.method,
});

/**
 * Whether a read names a pass with an active staff badge link: the probe of `classifyBadgeCode`, but
 * with the read's method, which the resolver needs to accept the read at all. It consumes nothing.
 */
export async function isBadgeRead(
  ctx: ServiceContext,
  actor: ScanActor,
  read: KioskBadgeRead,
): Promise<boolean> {
  const policy = await readBadgePolicy(ctx, actor.orgId);
  const resolved = await resolveBadgeRead(
    ctx,
    { orgId: actor.orgId, mode: actor.mode, actorKey: `scanner:${actor.scanner?.id ?? ''}` },
    read,
    policy,
  );
  if (resolved.ok) return true;
  return (
    resolved.cause === 'rolling_used' ||
    resolved.cause === 'pass_inactive' ||
    resolved.cause === 'print_inactive'
  );
}
