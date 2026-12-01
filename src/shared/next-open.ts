import { nextOpen } from '../passkit/template/access/hours.ts';
import type { SessionHours } from './contracts/scanning-sessions.ts';
import { KIOSK_COPY } from './copy/scan-kiosk.ts';
import { localDate } from './zoned.ts';

/** The next instant the hours open after `now`, within a week; null when always open or none is due. */
export function nextOpening(
  hours: SessionHours | null | undefined,
  timeZone: string,
  now: number,
): number | null {
  if (!hours) return null;
  const at = nextOpen([hours], timeZone, now);
  return at !== null && at > now ? at : null;
}

const formatter = (timeZone: string, withDay: boolean) =>
  new Intl.DateTimeFormat('en-US', {
    timeZone,
    ...(withDay ? { weekday: 'short' } : {}),
    hour: 'numeric',
    minute: '2-digit',
  });

/** "9:00 AM" later today, "Tue 9:00 AM" another day, both on the clock of `timeZone`. */
export function formatOpens(at: number, now: number, timeZone: string): string {
  const sameDay = localDate(at, timeZone) === localDate(now, timeZone);
  return formatter(timeZone, !sameDay).format(at);
}

/** "Opens Tue, 9:00 AM" for a closed kiosk, or null when no opening is due (it then says only "Closed"). */
export function opensLine(
  hours: SessionHours | null | undefined,
  timeZone: string,
  now: number,
): string | null {
  const at = nextOpening(hours, timeZone, now);
  return at === null
    ? null
    : KIOSK_COPY.state.opens.replace('{when}', formatOpens(at, now, timeZone));
}
