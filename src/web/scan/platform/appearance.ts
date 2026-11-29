import type { QueryClient } from '@tanstack/react-query';
import { applyPref, readPref, type ThemePref, writePref } from '../../lib/theme.tsx';

const ROLE_DEFAULT: Record<string, ThemePref> = {
  scan: 'system',
  customer: 'light',
  monitor: 'light',
  kiosk: 'light',
};

/** The device's setting, else its role's default. */
export function resolveAppearance(role: string, setting?: ThemePref): ThemePref {
  return setting ?? ROLE_DEFAULT[role];
}

/** Saved with the theme cookie, which theme-init.js reads before the next first paint. */
export const applyAppearance = (pref: ThemePref): void => {
  writePref(pref);
  applyPref(pref);
};

/** Before first paint: the customer screen, else the choice the last config left in the cookie. */
export const bootAppearance = (customer: boolean): ThemePref => (customer ? 'light' : readPref());

/** Re-applies when the session config arrives. */
export function followAppearance(client: QueryClient): () => void {
  return client.getQueryCache().subscribe(({ query }) => {
    if (query.queryKey[1] !== 'session') return;
    const scanner = (
      query.state.data as
        | { scanner?: { deviceRole: string; settings: { appearance?: ThemePref } } | null }
        | undefined
    )?.scanner;
    if (scanner)
      applyAppearance(resolveAppearance(scanner.deviceRole, scanner.settings.appearance));
  });
}
