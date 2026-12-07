import {
  type KioskDeviceSettings,
  KioskDeviceSettingsSchema,
} from '../../../shared/contracts/scan-kiosk.ts';
import { isKioskRole } from '../../../shared/scan-roles.ts';
import { requireEntitled } from '../../platform/entitlements.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/guard.ts';

/** Find me is a plan feature: Live refuses an org without it, Test waives it. */
export async function requireSelfCheckIn(ctx: ServiceContext, actor: ScanActor): Promise<void> {
  if (actor.mode === 'live') await requireEntitled(ctx, actor.orgId, 'scanning.selfCheckIn');
}

/** Leaving and a both-ways door are the in/out plan feature: Live refuses an org without it, Test waives it. */
export async function requireInOut(ctx: ServiceContext, actor: ScanActor): Promise<void> {
  if (actor.mode === 'live') await requireEntitled(ctx, actor.orgId, 'scanning.rules', 'inout');
}

/** The device's own kiosk settings; null off a kiosk (stored ones are ignored), absent or unreadable, which opens nothing. */
export function kioskSettingsOf(actor: ScanActor): KioskDeviceSettings | null {
  if (!isKioskRole(actor.scanner?.deviceRole)) return null;
  try {
    const raw: unknown = JSON.parse(actor.scanner?.settings ?? 'null');
    const kiosk = raw && typeof raw === 'object' && 'kiosk' in raw ? raw.kiosk : null;
    const parsed = KioskDeviceSettingsSchema.safeParse(kiosk);
    return parsed.success ? parsed.data : null;
  } catch {
    // A settings blob that is not JSON leaves every entry off.
    return null;
  }
}

/** Whether this kiosk offers Find me (or Leaving) for this kind of lookup. */
export function findMeOffered(
  settings: KioskDeviceSettings | null,
  kind: string,
  out: boolean,
): boolean {
  if (!settings) return false;
  const { entries, direction, findMeKinds } = settings;
  if (!(findMeKinds as string[]).includes(kind)) return false;
  return out ? entries.leaving && direction !== 'in' : entries.findMe && direction !== 'out';
}

/** Whether a confirm of this purpose is on for this kiosk. */
export function confirmOffered(settings: KioskDeviceSettings | null, leaving: boolean): boolean {
  if (!settings) return false;
  return leaving ? settings.entries.leaving : settings.entries.findMe;
}
