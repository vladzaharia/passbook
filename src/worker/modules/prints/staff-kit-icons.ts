import { ICON_PATHS } from './staff-kit-icon-data.ts';

/** Training pictogram names (`staff-training/situations.ts`) to the lucide outline that draws them until SK6's registry replaces this map. */
const ADAPTER: Readonly<Record<string, string>> = {
  'dead-phone': 'phone-off',
  'email-no-code': 'mail-x',
  'scan-tilt': 'scan-qr-code',
  'someone-elses-pass': 'user-round-x',
  'cracked-screen': 'smartphone',
  child: 'baby',
  'other-org-pass': 'building-complex',
  voided: 'ban',
  signpost: 'signpost',
  'lost-tag': 'tag',
  're-entry': 'door-open',
  'group-one-pass': 'users-round',
  screenshot: 'image',
  'cloud-off': 'cloud-off',
  card: 'credit-card',
  'full-room': 'users',
  desk: 'monitor',
  'calendar-clock': 'calendar-clock',
  'calendar-x': 'calendar-x',
  'shield-user': 'shield-user',
  hash: 'hash',
  'user-round-search': 'user-round-search',
  'id-card-lanyard': 'id-card-lanyard',
  'undo-2': 'undo-2',
  clock: 'clock',
};

const FALLBACK = 'circle-question-mark';

/** The 24-grid outline paths of a pictogram; an unknown name draws a question mark, never nothing. */
export function pictogramPaths(name: string): readonly string[] {
  return ICON_PATHS[ADAPTER[name] ?? name] ?? ICON_PATHS[FALLBACK] ?? [];
}
