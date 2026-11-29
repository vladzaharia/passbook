import type { QueryClient } from '@tanstack/react-query';
import { applyPref, type ThemePref } from '../../lib/theme.tsx';

const DEVICE_KEY = 'scan-appearance';

const ROLE_DEFAULT = {
  scan: 'system',
  customer: 'light',
  monitor: 'light',
  kiosk: 'light',
} as const;
type Role = keyof typeof ROLE_DEFAULT;

/** The device's setting, else its role's default. */
export function resolveAppearance(role: Role, setting?: ThemePref): ThemePref {
  return setting ?? ROLE_DEFAULT[role];
}

const isPref = (value: unknown): value is ThemePref =>
  value === 'system' || value === 'light' || value === 'dark';

function readDevicePref(): ThemePref | null {
  try {
    const value = localStorage.getItem(DEVICE_KEY);
    return isPref(value) ? value : null;
  } catch {
    return null;
  }
}

/** Kept under a scan-only key: the site-wide personal theme cookie is the user's own. */
export const applyAppearance = (pref: ThemePref): void => {
  try {
    localStorage.setItem(DEVICE_KEY, pref);
  } catch {
    // storage blocked: the theme still applies for this page
  }
  applyPref(pref);
};

/** Before first paint: the device's last config choice, else the role's boot default. */
export const bootAppearance = (customer: boolean): ThemePref =>
  readDevicePref() ?? (customer ? 'light' : 'system');

/** Re-applies when the session config arrives. */
export function followAppearance(client: QueryClient): () => void {
  return client.getQueryCache().subscribe(({ query }) => {
    if (query.queryKey[1] !== 'session') return;
    const scanner = (
      query.state.data as
        | { scanner?: { deviceRole: Role; settings: { appearance?: ThemePref } } | null }
        | undefined
    )?.scanner;
    if (scanner)
      applyAppearance(resolveAppearance(scanner.deviceRole, scanner.settings.appearance));
  });
}
