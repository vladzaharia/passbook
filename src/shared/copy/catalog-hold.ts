import { DEFAULT_TIME_ZONE } from '../time-zone.ts';

/** Hours a publish that turns a gate on or up waits before it applies. */
export const CATALOG_HOLD_HOURS = 24;

/** Dec 4, 2026, 9:30 AM in the default zone: the hold has no org, so the platform's zone names the time. */
export const holdWhen = (ms: number): string =>
  new Intl.DateTimeFormat('en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: DEFAULT_TIME_ZONE,
  }).format(ms);

/** Words of the held-publish mail and the publish dialog. */
export const CATALOG_HOLD_COPY = {
  subject: (version: number) => `Catalog v${version} is held`,
  title: 'Publish held',
  body: (version: number, keys: string[], orgs: number, at: number) =>
    `Catalog v${version} turns on or raises ${keys.join(', ')} for ${orgs} organization${orgs === 1 ? '' : 's'}. It applies ${holdWhen(at)} unless an admin cancels it.`,
  action: 'Review or cancel',
  held: (at: number) => `Applies after ${CATALOG_HOLD_HOURS} h, ${holdWhen(at)}.`,
  review: `Applies after ${CATALOG_HOLD_HOURS} h`,
  cancel: 'Cancel publish',
  cancelled: 'Publish cancelled.',
} as const;
