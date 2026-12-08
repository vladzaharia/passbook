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
  /**
   * Who owns the backlight. `page`: the page sets it through the `brightness` op (customer, monitor,
   * kiosk). `system`: the shell refuses the op with `NOT_PERMITTED` even when `ops` is `'any'`, so a
   * staff or personal phone is never dimmed. An unmanaged device (no stored type) is `system`.
   */
  brightness: 'page' | 'system';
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
  'brightness',
  'inputs',
] as const;

/**
 * Shell rules for the `brightness` op (G15, `native-shell.ts`). Not schema-checkable; both shells
 * implement them and `BRIDGE.md` repeats them.
 * 1. Honoured only from the `/scan` main frame of the app origin and only when the stored profile has
 *    `brightness: 'page'` (customer, monitor, kiosk). Listed above for the locked profiles, but the
 *    list alone is not enough: scanner and operator have `ops: 'any'`, so the shell checks the
 *    capability on every op and every ramp tick and answers `NOT_PERMITTED` (`isOpAllowed` does the
 *    same here). The per-type value is pinned by the TS test here; the iOS and Android mirrors derive it from `locks` and
 *    pin it in their own drift tests when B2 and B3 land.
 * 2. Input is not trusted: a non-number, NaN, a non-integer `rampMs` or an unknown key answers
 *    `UNSUPPORTED`, never silence. A valid level clamps to `[0.05, 1]` and `rampMs` to `[0, 5000]`.
 * 3. Latest op wins: a new op cancels a running ramp and ramps from the current value, linear, in
 *    steps of at most 30 a second, changing only the brightness field. Ops that arrive faster than
 *    the steps coalesce to the latest. Where the platform skips animation (reduced motion, animator
 *    scale 0) the level applies at once.
 * 4. The shell captures the system level before its first change (iOS persists `{original,
 *    lastWritten}` first) and restores it on leaving the foreground, on `restoreBrightness` and on
 *    `level: null`. `null` ramps to the captured level over `rampMs` (0 or absent: at once), then
 *    stops overriding; with nothing captured it answers `ok` and does nothing. iOS restores a stored
 *    original at launch only while the screen still reads `lastWritten`, and captures again on each
 *    return to the foreground.
 * 5. In the background the shell keeps the requested level, answers `ok` and applies it on return;
 *    it never refuses for being backgrounded. A transient state is never `UNSUPPORTED`.
 * 6. Only `UNSUPPORTED` (the device cannot, for example an external screen) and the profile's
 *    `NOT_PERMITTED` mean "use the overlay" (`latchesOverlay`).
 * 7. The page sends only on a change of the resolved target. The screen that owns brightness sends
 *    `level: null` when it goes away: on unmount, on `pagehide`, on a `removed` or unpaired result, on
 *    a type switch and before it shows any non-screen route (pairing, error, sign-in). A removed screen
 *    at the sleep floor must not stay at 5% showing "Removed. Ask staff.". B0 applies no brightness
 *    on the page; B1a implements this rule and is bound by it.
 * 8. Levels are the platform's own scale; Android maps the level through `level ** 2.2` so the two
 *    shells look alike. Android sets only the window's `screenBrightness`, never `Settings.System`, so
 *    a crash reverts it with the window.
 * 9. The shell also restores, and cancels any ramp, whenever the profile that applies is `system` (a
 *    release or unpair that lands after an op), on page start or reset, when the web content or
 *    renderer process goes away, on resign-active or pause, and on scene disconnect or destroy.
 *    Android changes only the window's `screenBrightness` (null is `BRIGHTNESS_OVERRIDE_NONE`).
 *    iOS answers `UNSUPPORTED` when the page is not on the built-in screen (an external display).
 * 10. A shell must not advertise the `brightness` feature until its `restoreBrightness` teardown step
 *    is real (B2 iOS, B3 Android). In B0 both steps are no-ops and neither shell advertises it.
 * Keep-awake is not an op: it stays with the profile (`awake`).
 */

const LOCKED: DeviceModeProfile = {
  lock: 'enter',
  awake: 'always',
  bars: 'hidden',
  orientation: 'current',
  secondaries: 'off',
  navigation: 'scanOnly',
  ops: LOCKED_PROFILE_ALLOWED_OPS,
  brightness: 'page',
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
    brightness: 'system',
  },
  operator: {
    lock: 'leave',
    awake: 'foreground',
    bars: 'shown',
    orientation: 'current',
    secondaries: 'preset',
    navigation: 'app',
    ops: 'any',
    brightness: 'system',
  },
  customer: LOCKED,
  monitor: LOCKED,
  kiosk: LOCKED,
};

/** Whether a profile lets the page send this op. Default deny. */
export function isOpAllowed(profile: DeviceModeProfile, ref: OpRef): boolean {
  if (ref.op === 'brightness' && profile.brightness !== 'page') return false;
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
  'restoreBrightness',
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
