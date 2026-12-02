import type { ScannerApp } from './contracts/scanner-apps.ts';
import { SCANNER_APP_LABELS } from './copy/scanner-apps.ts';

/**
 * Where staff get the PassBook scanner app. Changed only through a pull request: an install link is a
 * malware vector, so it is never an admin or platform setting. A channel with no URL yet is left out of
 * the response. Facts: docs/operations.md "App distribution".
 */
export type ScannerAppPlatform = ScannerApp['platform'];
export type ScannerAppKind = ScannerApp['kind'];
export type ScannerAppAvailability = ScannerApp['availability'];

/** The wire shape with the URL optional: a channel without one is left out. */
export type ScannerAppChannel = Omit<ScannerApp, 'url'> & { url?: string };

/** Hosts a channel URL may use; `scanner-apps.test.ts` fails on any other. */
export const SCANNER_APP_HOSTS: readonly string[] = [
  'vladzaharia.github.io',
  'testflight.apple.com',
  'play.google.com',
];

const PAGES = 'https://vladzaharia.github.io/passbook';
/** SHA-256 of the F-Droid repo index key (docs/operations.md); the app checks it when the repo is added. */
const FDROID_FINGERPRINT = 'B1487911B4DCC4D9B797DE9E7A1500245FD27171A90C807A1AB0FF352ABD2425';

/** TestFlight and Play internal testing have no link in code yet: add them here, by pull request, once the owner has them. */
export const SCANNER_APPS: readonly ScannerAppChannel[] = [
  {
    platform: 'ios',
    kind: 'installPage',
    label: SCANNER_APP_LABELS.installPage,
    url: `${PAGES}/`,
    availability: 'public',
  },
  {
    platform: 'android',
    kind: 'installPage',
    label: SCANNER_APP_LABELS.installPage,
    url: `${PAGES}/`,
    availability: 'public',
  },
  {
    platform: 'ios',
    kind: 'altstore',
    label: SCANNER_APP_LABELS.altstore,
    url: `${PAGES}/altstore/source.json`,
    availability: 'sideload',
  },
  {
    platform: 'android',
    kind: 'fdroid',
    label: SCANNER_APP_LABELS.fdroid,
    url: `${PAGES}/fdroid/repo?fingerprint=${FDROID_FINGERPRINT}`,
    availability: 'sideload',
  },
];

/** The Pages host serves other projects too: only this one's path counts. */
const PAGES_HOST = 'vladzaharia.github.io';

/** https, an allowed host, no userinfo or port; on the Pages host only under /passbook/. */
export function isAllowedScannerAppUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return false;
    if (!SCANNER_APP_HOSTS.includes(u.hostname)) return false;
    return u.hostname !== PAGES_HOST || u.pathname.startsWith('/passbook/');
  } catch {
    return false;
  }
}

/** The channels that have an https URL on an allowed host. */
export function availableScannerApps(
  list: readonly ScannerAppChannel[] = SCANNER_APPS,
): (ScannerAppChannel & { url: string })[] {
  return list.flatMap((c) =>
    c.url && isAllowedScannerAppUrl(c.url) ? [{ ...c, url: new URL(c.url).href }] : [],
  );
}
