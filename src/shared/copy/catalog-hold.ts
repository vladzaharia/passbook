import { CATALOG_HOLD_HOURS } from '../contracts/catalog-publish.ts';
import { DEFAULT_TIME_ZONE } from '../time-zone.ts';

/** Dec 4, 2026, 9:30 AM PST in the default zone: the hold has no org, so the platform's zone names the time. */
export const holdWhen = (ms: number): string =>
  new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: DEFAULT_TIME_ZONE,
    timeZoneName: 'short',
  }).format(ms);

/** Words of the held-publish mail and the publish dialog. */
export const CATALOG_HOLD_COPY = {
  subject: (version: number) => `Catalog v${version} is held`,
  title: 'Publish held',
  body: (version: number, keys: string[], orgs: number, at: number) =>
    `Catalog v${version} turns on, raises or changes ${keys.join(', ')} for ${orgs} organization${orgs === 1 ? '' : 's'}. It applies ${holdWhen(at)} unless an admin cancels it.`,
  grewSubject: (version: number) => `Catalog v${version} hold cancelled`,
  grewTitle: 'Publish cancelled',
  grewBody: (version: number, keys: string[]) =>
    `Plan changes during the hold raise more than was announced (${keys.join(', ')}). Catalog v${version} was not published. Review it and publish again.`,
  action: 'Review or cancel',
  held: (at: number) => `Applies after ${CATALOG_HOLD_HOURS} h, ${holdWhen(at)}.`,
  review: `Applies after ${CATALOG_HOLD_HOURS} h`,
  cancel: 'Cancel publish',
  cancelled: 'Publish cancelled.',
} as const;
