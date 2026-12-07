// Real-device viewports for door-screen design and screenshots. Source of truth for the numbers and
// their checks: ~/kb/projects/wallet/work/screens/DEVICES.md. Android CSS sizes are derived (px / DPR at
// the default display size); rows marked `derived` need a real-unit check before they are frozen.
export type ViewportKind = 'scanner' | 'operator' | 'customer' | 'lobby' | 'console';
export type Orientation = 'portrait' | 'landscape';
export type RunsIn =
  | 'ios-shell'
  | 'android-shell'
  | 'browser'
  | 'chrome-kiosk'
  | 'silk-kiosk'
  | 'external-display';

export type DeviceViewport = {
  id: string;
  label: string;
  kind: ViewportKind;
  width: number;
  height: number;
  dpr: number;
  orientation: Orientation;
  runsIn: RunsIn;
};

const vp = (
  id: string,
  label: string,
  kind: ViewportKind,
  width: number,
  height: number,
  dpr: number,
  runsIn: RunsIn,
): DeviceViewport => ({
  id,
  label,
  kind,
  width,
  height,
  dpr,
  orientation: width > height ? 'landscape' : 'portrait',
  runsIn,
});

export const VIEWPORTS: readonly DeviceViewport[] = [
  vp(
    'android-360x640',
    'Honeywell CT40/CT45, Datalogic Memor 11 (derived)',
    'scanner',
    360,
    640,
    2,
    'android-shell',
  ),
  vp('android-360x720', 'Sunmi L2s (derived)', 'scanner', 360, 720, 2, 'android-shell'),
  vp('android-360x800', 'Sunmi L3 (derived)', 'scanner', 360, 800, 2, 'android-shell'),
  vp(
    'zebra-411x823',
    'Zebra TC22/TC27/TC53/TC58 (derived)',
    'scanner',
    411,
    823,
    2.625,
    'android-shell',
  ),
  vp('iphone-se-375x667', 'iPhone SE', 'scanner', 375, 667, 2, 'ios-shell'),
  vp('iphone-14-390x844', 'iPhone 14', 'scanner', 390, 844, 3, 'ios-shell'),
  vp('iphone-16-393x852', 'iPhone 15/16', 'scanner', 393, 852, 3, 'ios-shell'),
  vp('iphone-16-pro-max-440x956', 'iPhone 16 Pro Max', 'scanner', 440, 956, 3, 'ios-shell'),
  vp('ipad-mini-744x1133', 'iPad mini', 'operator', 744, 1133, 2, 'ios-shell'),
  vp('ipad-820x1180', 'iPad 10th gen', 'operator', 820, 1180, 2, 'ios-shell'),
  vp('ipad-landscape-1180x820', 'iPad 10th gen landscape', 'operator', 1180, 820, 2, 'ios-shell'),
  vp('ipad-pro-13-1032x1376', 'iPad Pro 13"', 'operator', 1032, 1376, 2, 'ios-shell'),
  vp('tab-a9-800x1280', 'Galaxy Tab A9+, Fire HD 10', 'operator', 800, 1280, 1.5, 'android-shell'),
  vp('tab-s9-800x1280', 'Galaxy Tab S9', 'operator', 800, 1280, 2, 'android-shell'),
  vp('laptop-1280x800', 'Laptop', 'operator', 1280, 800, 2, 'browser'),
  vp('monitor-1920x1080', 'Monitor or TV', 'customer', 1920, 1080, 1, 'browser'),
  vp('monitor-portrait-1080x1920', 'Portrait monitor', 'customer', 1080, 1920, 1, 'browser'),
  vp(
    'sunmi-duo-1280x800',
    'Sunmi D3 Pro / T3 customer display',
    'customer',
    1280,
    800,
    1,
    'external-display',
  ),
  vp(
    'sunmi-t2s-1024x600',
    'Sunmi D2s / T2s secondary display',
    'customer',
    1024,
    600,
    1,
    'external-display',
  ),
  vp('lobby-ipad-820x1180', 'Lobby iPad 10th gen', 'lobby', 820, 1180, 2, 'ios-shell'),
  vp('lobby-ipad-landscape-1180x820', 'Lobby iPad landscape', 'lobby', 1180, 820, 2, 'ios-shell'),
  vp(
    'lobby-tab-800x1280',
    'Lobby Galaxy Tab A9+ / Fire HD 10',
    'lobby',
    800,
    1280,
    1.5,
    'android-shell',
  ),
  vp(
    'lobby-kiosk-1080x1920',
    'Lobby portrait kiosk (Elo 15.6/21.5, PC)',
    'lobby',
    1080,
    1920,
    1,
    'chrome-kiosk',
  ),
  vp('lobby-kiosk-1920x1080', 'Lobby landscape kiosk', 'lobby', 1920, 1080, 1, 'chrome-kiosk'),
  vp('lobby-counter-1024x600', 'Lobby 7-8" counter tablet', 'lobby', 1024, 600, 1, 'browser'),
  vp('console-390x844', 'Console, phone width', 'console', 390, 844, 2, 'browser'),
  vp('console-820x1180', 'Console, tablet width', 'console', 820, 1180, 2, 'browser'),
  vp('console-1280x800', 'Console, laptop', 'console', 1280, 800, 2, 'browser'),
  vp('console-1440x900', 'Console, desktop', 'console', 1440, 900, 2, 'browser'),
];

/** Default shot sets from DEVICES.md "Shot set". Phones are not Lobby targets. */
export const SHOT_SETS: Record<ViewportKind, readonly string[]> = {
  scanner: ['android-360x720', 'iphone-14-390x844', 'ipad-820x1180', 'laptop-1280x800'],
  operator: ['android-360x720', 'iphone-14-390x844', 'ipad-820x1180', 'laptop-1280x800'],
  customer: [
    'monitor-1920x1080',
    'monitor-portrait-1080x1920',
    'sunmi-duo-1280x800',
    'ipad-820x1180',
    'ipad-landscape-1180x820',
  ],
  lobby: [
    'lobby-ipad-820x1180',
    'lobby-ipad-landscape-1180x820',
    'lobby-tab-800x1280',
    'lobby-kiosk-1080x1920',
    'lobby-kiosk-1920x1080',
    'lobby-counter-1024x600',
  ],
  console: ['console-390x844', 'console-820x1180', 'console-1280x800', 'console-1440x900'],
};

export function shotSet(kind: ViewportKind): DeviceViewport[] {
  return SHOT_SETS[kind].map((id) => {
    const found = VIEWPORTS.find((v) => v.id === id);
    if (!found) throw new Error(`Unknown viewport ${id}`);
    return found;
  });
}
