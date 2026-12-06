import { SessionHoursSchema } from '../../../shared/contracts/scanning-sessions.ts';
import { CALENDAR_ZONE } from '../../../shared/time-zone.ts';
import { localDate } from '../../../shared/zoned.ts';
import { parseJsonValue } from '../../platform/json-column.ts';
import { CARD_COPY } from './staff-kit-cards-copy.ts';
import { clock } from './staff-kit-session.ts';

const KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;

/** Runs of consecutive days as "Mon to Wed, Fri"; two days read "Mon, Tue". */
function dayList(idx: readonly number[]): string {
  const runs: number[][] = [];
  for (const i of idx) {
    const last = runs[runs.length - 1];
    if (last && last[last.length - 1] === i - 1) last.push(i);
    else runs.push([i]);
  }
  return runs
    .map((r) => {
      const first = CARD_COPY.days[r[0] ?? 0];
      const last = CARD_COPY.days[r[r.length - 1] ?? 0];
      if (r.length === 1) return first;
      return r.length === 2 ? `${first}, ${last}` : `${first} to ${last}`;
    })
    .join(', ');
}

const MAX_DATES = 4;

/** "6 pm to midnight": an end at 24:00 or 00:00 is midnight. */
function spanText(s: string): string {
  const end = s.slice(6);
  return `${clock(s.slice(0, 5))} to ${end === '00:00' ? CARD_COPY.midnight : clock(end)}`;
}

/**
 * A week of opening hours as one line per run of days with the same spans, then the dated exceptions
 * still ahead of `now` (closed dates and their own hours), then the zone the times are in. Empty when
 * no hours are set.
 */
export function weekLines(raw: string | null, zone: string, now: number): string[] {
  if (!raw) return [];
  const parsed = SessionHoursSchema.safeParse(parseJsonValue(raw, 'scanning_sessions.hours'));
  if (!parsed.success) return [];
  const bySpans = new Map<string, number[]>();
  for (const [i, key] of KEYS.entries()) {
    const spans = parsed.data[key];
    if (!spans || spans.length === 0) continue;
    const text = spans.map(spanText).join(', ');
    bySpans.set(text, [...(bySpans.get(text) ?? []), i]);
  }
  const lines = [...bySpans].map(([text, idx]) => `${dayList(idx)}: ${text}`);
  const today = localDate(now, zone);
  const ahead = Object.entries(parsed.data.dates ?? {})
    .filter(([date]) => date >= today)
    .sort(([a], [b]) => a.localeCompare(b));
  for (const [date, spans] of ahead.slice(0, MAX_DATES)) {
    const day = new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      timeZone: CALENDAR_ZONE,
    }).format(Date.parse(`${date}T12:00:00Z`));
    lines.push(`${day}: ${spans.length > 0 ? spans.map(spanText).join(', ') : CARD_COPY.closed}`);
  }
  if (ahead.length > MAX_DATES)
    lines.push(CARD_COPY.moreDates.replace('{n}', String(ahead.length - MAX_DATES)));
  const abbr = new Intl.DateTimeFormat('en-US', { timeZoneName: 'short', timeZone: zone })
    .formatToParts(now)
    .find((p) => p.type === 'timeZoneName')?.value;
  lines.push(CARD_COPY.timesIn.replace('{zone}', abbr ?? zone));
  return lines;
}
