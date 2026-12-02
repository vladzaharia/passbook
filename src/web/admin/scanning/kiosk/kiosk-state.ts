import {
  type KioskDeviceSettings,
  KioskDeviceSettingsSchema,
  type KioskStatus,
} from '@/shared/contracts/scan-kiosk.ts';
import type { ScanningDevice } from '@/shared/contracts/scanning-sessions.ts';
import type { Tone } from '@/web/lib/status.ts';

export type KioskChipKey =
  | 'revoked'
  | 'not_paired'
  | 'stopped'
  | 'paused'
  | 'offline'
  | 'closed'
  | 'online';

export const KIOSK_CHIP: Record<KioskChipKey, { label: string; tone: Tone }> = {
  revoked: { label: 'Revoked', tone: 'danger' },
  not_paired: { label: 'Needs pairing', tone: 'warning' },
  stopped: { label: 'Closed', tone: 'neutral' },
  paused: { label: 'Paused', tone: 'warning' },
  offline: { label: 'Offline', tone: 'neutral' },
  closed: { label: 'Closed', tone: 'neutral' },
  online: { label: 'Online', tone: 'success' },
};

/**
 * The one state a kiosk shows. Pause is the admin's word, so it wins over a stale connection;
 * Closed is the kiosk's own report (hours, a held session) or the session having ended.
 */
export function kioskChipKey(
  device: Pick<ScanningDevice, 'revoked' | 'paired' | 'online'>,
  screen: KioskStatus['screen'] | undefined,
  stopped = false,
): KioskChipKey {
  if (device.revoked) return 'revoked';
  if (!device.paired) return 'not_paired';
  if (stopped) return 'stopped';
  if (screen === 'paused') return 'paused';
  if (!device.online) return 'offline';
  return screen === 'closed' ? 'closed' : 'online';
}

/** The state name the mirror shows: never what a guest typed or who they are. */
export const SCREEN_NAME: Record<NonNullable<KioskStatus['screen']>, string> = {
  home: 'Welcome',
  welcome: 'Checked in',
  goodbye: 'Goodbye',
  choose: 'Choosing',
  partial: 'Part of a group',
  see_desk: 'See the desk',
  locked: 'Locked',
  paused: 'Paused',
  closed: 'Closed',
};

export type BuddyLook = { mood: 'happy' | 'flat' | 'sad' | 'curious'; scene?: 'wave' | 'sorry' };

export function buddyLook(screen: KioskStatus['screen'] | undefined): BuddyLook {
  switch (screen) {
    case 'welcome':
    case 'goodbye':
      return { mood: 'happy', scene: 'wave' };
    case 'locked':
      return { mood: 'sad', scene: 'sorry' };
    case 'choose':
    case 'partial':
    case 'see_desk':
      return { mood: 'curious' };
    case 'paused':
    case 'closed':
      return { mood: 'flat' };
    default:
      return { mood: 'happy' };
  }
}

/** `72%, charging`, or null when the device reports none (an iPad sends no battery). */
export function batteryText(battery: KioskStatus['battery'] | undefined): string | null {
  if (!battery) return null;
  return `${battery.pct}%${battery.charging ? ', charging' : ''}`;
}

/** The kiosk's own settings as stored, or null while the server sends none. */
export function kioskSettings(device: Pick<ScanningDevice, 'kiosk'>): KioskDeviceSettings | null {
  const parsed = KioskDeviceSettingsSchema.safeParse(device.kiosk);
  return parsed.success ? parsed.data : null;
}

export const PATH_LABELS = [
  ['pass', 'Pass'],
  ['findMe', 'Find me'],
  ['code', 'Code'],
  ['walkIn', 'Walk-in'],
  ['leaving', 'Leaving'],
] as const;
