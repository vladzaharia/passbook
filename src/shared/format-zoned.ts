import { formatDayIn } from './format-date.ts';

// Formatters build on first use and are cached, so importing this module (the Worker included)
// constructs no Intl object. web/lib/format.ts re-exports these.
const LOCALE = 'en-US';
const TIME = new Map<string, Intl.DateTimeFormat>();
const ABBR = new Map<string, Intl.DateTimeFormat>();

/** 6:17 PM on the clock of `timeZone`. */
export function formatTimeIn(ms: number, timeZone: string): string {
  let formatter = TIME.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(LOCALE, { hour: 'numeric', minute: '2-digit', timeZone });
    TIME.set(timeZone, formatter);
  }
  return formatter.format(ms);
}

/** Nov 27, 2026, 2:53 AM, on the clock of `timeZone`: the one date-time shape, in the org's zone. */
export function formatDateTimeIn(ms: number, timeZone: string): string {
  return `${formatDayIn(ms, timeZone)}, ${formatTimeIn(ms, timeZone)}`;
}

/** The zone's short name ("EDT") at `ms`, to tell apart the two 1:00 AM hours of a clock change. */
export function formatZoneAbbr(ms: number, timeZone: string): string {
  let formatter = ABBR.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(LOCALE, { timeZone, timeZoneName: 'short' });
    ABBR.set(timeZone, formatter);
  }
  return formatter.formatToParts(ms).find((p) => p.type === 'timeZoneName')?.value ?? '';
}
