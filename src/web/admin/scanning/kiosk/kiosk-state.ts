import {
  type KioskDeviceSettings,
  KioskDeviceSettingsSchema,
  type KioskStatus,
} from '@/shared/contracts/scan-kiosk.ts';
import type { ScanningDevice } from '@/shared/contracts/scanning-sessions.ts';
import type { Tone } from '@/web/lib/status.ts';
import { KIOSK_TIMING } from '@/web/scan/kiosk/timing.ts';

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

/** What the admin last asked of the kiosk, kept until the kiosk's next heartbeat confirms it. */
export type PauseIntent = { paused: boolean; at: number };

/** A kiosk reports every heartbeat; a reading older than two is no longer live. */
const STALE_AFTER_MS = 2 * KIOSK_TIMING.HEARTBEAT;

/**
 * Whether the kiosk is paused: the admin's intent until a heartbeat sent at least one interval
 * after it arrives (an earlier one may predate the kiosk handling the action).
 */
export function isPaused(
  screen: KioskStatus['screen'] | undefined,
  reportedAt: number | null | undefined,
  intent: PauseIntent | undefined,
): boolean {
  if (intent && (reportedAt == null || reportedAt - intent.at < KIOSK_TIMING.HEARTBEAT)) {
    return intent.paused;
  }
  return screen === 'paused';
}

/**
 * The one state a kiosk shows, first match wins: Revoked, Needs pairing, Closed (session ended),
 * Offline, Paused, Closed (the kiosk's own hours or hold), Online. A lost connection beats a
 * stale Paused; a fresh admin Pause shows at once as `paused`.
 */
export function kioskChipKey(
  device: Pick<ScanningDevice, 'revoked' | 'paired' | 'online'>,
  paused: boolean,
  screen: KioskStatus['screen'] | undefined,
  stopped = false,
): KioskChipKey {
  if (device.revoked) return 'revoked';
  if (!device.paired) return 'not_paired';
  if (stopped) return 'stopped';
  if (!device.online) return 'offline';
  if (paused) return 'paused';
  return screen === 'closed' ? 'closed' : 'online';
}

/** The readings (battery, camera) are last reported, not live: offline, or older than two heartbeats. */
export function readingsStale(
  key: KioskChipKey,
  reportedAt: number | null | undefined,
  now: number,
) {
  if (reportedAt == null) return false;
  return key === 'offline' || now - reportedAt > STALE_AFTER_MS;
}

/** The state name the mirror shows: never what a guest typed or who they are. */
export const SCREEN_NAME: Record<NonNullable<KioskStatus['screen']>, string> = {
  home: 'Waiting',
  welcome: 'Checked in',
  goodbye: 'Goodbye',
  choose: 'Choosing',
  partial: 'Part of a group',
  see_desk: 'See the desk',
  staff_approve: 'Staff approving',
  locked: 'Locked',
  paused: 'Paused',
  closed: 'Closed',
};

/** The name on the mirror strip: the kiosk's state when it is not live, else its screen. */
export function mirrorName(key: KioskChipKey, screen: KioskStatus['screen'] | undefined): string {
  if (key !== 'online') return KIOSK_CHIP[key].label;
  return screen ? SCREEN_NAME[screen] : 'Waiting';
}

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
