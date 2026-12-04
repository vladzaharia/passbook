import type { DEVICE_TYPES } from '../scan-roles.ts';

/**
 * Per-profile rules the shell applies from the stored device type (`native-device-mode.ts` says how
 * it learns the type). Shell rules here are not schema-checkable; both shells implement them.
 */

export type DeviceTypeName = (typeof DEVICE_TYPES)[number];

/** An op as the shell sees it: its name and, where it has one, its `intent`. */
export type OpRef = { op: string; intent?: string };

/**
 * `scanOnly` is a shell rule: the shell cancels external links, the OIDC sign-in intercept, new
 * windows, the file chooser, downloads, print, share sheets and JS dialogs, and keeps the main
 * frame on `/scan`. `app` is the staff app's normal navigation.
 */
export type DeviceModeNavigation = 'scanOnly' | 'app';

/** `any`: every op the shell knows. A list: exactly these (default deny). */
export type OpAllow = 'any' | readonly string[];

export type DeviceModeProfile = {
  /** `enter` the lock when the stored type applies; `leave` releases it. */
  lock: 'enter' | 'leave';
  awake: 'armed' | 'foreground' | 'always';
  bars: 'shown' | 'hidden';
  orientation: 'current';
  secondaries: 'preset' | 'off';
  navigation: DeviceModeNavigation;
  ops: OpAllow;
};

/**
 * Allow-list for Kiosk, Customer screen and Monitor. An entry is `name` or `name:intent`. Only a
 * `read` intent passes for `tagSession` (an absent intent means `read`) and `readerArm`; `write` and
 * `program` are refused, as are `apdu`, `tagCommand`, `readerApdu`, `tagWrite`, `signIn`,
 * `openSettings`, `openWindow`, `assignDisplays`, `displayPost`, `lockTask` and any op not listed,
 * including ones a later wire version adds. Refusal answers `shellResult {ok:false, code:'NOT_PERMITTED'}`.
 */
export const LOCKED_PROFILE_ALLOWED_OPS = [
  'hello',
  'start',
  'stop',
  'result',
  'haptic',
  'scanAck',
  'revise',
  'dropped',
  'nfcRead',
  'tagRead',
  'tagCancel',
  'crashReportsAck',
  'deviceMode',
  'readerDiscover',
  'readerPair',
  'readerForget',
  'readerMode',
  'readerCardDone',
  'readerArm:read',
  'tagSession:read',
  'tagSessionEnd',
] as const;

const LOCKED: DeviceModeProfile = {
  lock: 'enter',
  awake: 'always',
  bars: 'hidden',
  orientation: 'current',
  secondaries: 'off',
  navigation: 'scanOnly',
  ops: LOCKED_PROFILE_ALLOWED_OPS,
};

/**
 * Keyed on the stored type, never the view: a lapsed Kiosk keeps its lock. A staff profile leaves
 * the lock alone, which keeps `lockTask` usable on A7's dedicated Staff device.
 */
export const DEVICE_MODE_PROFILES: Record<DeviceTypeName, DeviceModeProfile> = {
  scanner: {
    lock: 'leave',
    awake: 'armed',
    bars: 'shown',
    orientation: 'current',
    secondaries: 'preset',
    navigation: 'app',
    ops: 'any',
  },
  operator: {
    lock: 'leave',
    awake: 'foreground',
    bars: 'shown',
    orientation: 'current',
    secondaries: 'preset',
    navigation: 'app',
    ops: 'any',
  },
  customer: LOCKED,
  monitor: LOCKED,
  kiosk: LOCKED,
};

/** Whether a profile lets the page send this op. Default deny. */
export function isOpAllowed(profile: DeviceModeProfile, ref: OpRef): boolean {
  if (profile.ops === 'any') return true;
  if (ref.op === 'tagSession') return profile.ops.includes(`tagSession:${ref.intent ?? 'read'}`);
  if (ref.intent !== undefined) return profile.ops.includes(`${ref.op}:${ref.intent}`);
  return profile.ops.includes(ref.op);
}

/** The shell does these on every type change and main-frame reload, before applying the profile. */
export const DEVICE_MODE_TEARDOWN = [
  'disarmScan',
  'endNfcSession',
  'stopReaders',
  'dismissHelpAlert',
  'dismissAuthSheet',
  'closeSecondaryWebViews',
  'dropKeepAwake',
] as const;

/**
 * Only on a matching `unpaired` 401, or a lost credential or foreign-device read while locked;
 * never on a reload or an admin's in-place type switch: the next holder inherits nothing.
 */
export const DEVICE_MODE_RELEASE_WIPE = [
  'wipeCookie',
  'wipeWebsiteData',
  'wipePushToken',
  'wipeOfflineQueue',
  'wipeCachedRosters',
] as const;
