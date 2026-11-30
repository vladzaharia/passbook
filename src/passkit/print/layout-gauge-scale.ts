/** The two fixed scales of a `gauge` (01 2.6.2): where a span of two time roles lands, in the org's zone. Never the clock. */
import { DEFAULT_TIME_ZONE, isCalendarMidnight } from '../../shared/time-zone.ts';

export type GaugeScale = 'clock' | 'month';

/** Covered stretches as fractions of the scale, each `[start, end]` within 0..1, and the scale's cell count. */
export interface GaugeSpans {
  spans: [number, number][];
  /** Day cells in a month; 12 hours on a clock. */
  cells: number;
}

interface Wall {
  year: number;
  month: number;
  day: number;
  minutes: number;
}

/** A calendar date stored as midnight UTC reads as that day in every zone; other instants read in the zone. */
function wall(ms: number, zone: string): Wall | undefined {
  const date = new Date(ms);
  const tz = isCalendarMidnight(date.toISOString()) ? 'UTC' : zone;
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
    }).formatToParts(date);
  } catch {
    return undefined;
  }
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const out = {
    year: n('year'),
    month: n('month'),
    day: n('day'),
    minutes: n('hour') * 60 + n('minute'),
  };
  return Object.values(out).every(Number.isFinite) ? out : undefined;
}

const daysIn = (year: number, month: number): number =>
  new Date(Date.UTC(year, month, 0)).getUTCDate();
const HALF_DAY = 720;

/**
 * `clock`: a 12-hour dial from twelve o'clock; the arc runs from the start's time of day to the end's,
 * a full turn when the span is 12 hours or more. `month`: the day cells of the start's month; the days from
 * the start's to the end's are covered, through month end when the end falls in a later month.
 */
export function gaugeSpans(
  scale: GaugeScale,
  from: number | undefined,
  to: number | undefined,
  zone: string | undefined,
): GaugeSpans | undefined {
  if (from === undefined || to === undefined || !Number.isFinite(from + to) || to < from)
    return undefined;
  const tz = zone ?? DEFAULT_TIME_ZONE;
  const [a, b] = [wall(from, tz), wall(to, tz)];
  if (!a || !b) return undefined;
  if (scale === 'clock') {
    if (to - from >= HALF_DAY * 60_000) return { spans: [[0, 1]], cells: 12 };
    const [s, e] = [(a.minutes % HALF_DAY) / HALF_DAY, (b.minutes % HALF_DAY) / HALF_DAY];
    if (s === e) return undefined;
    return {
      spans:
        s < e
          ? [[s, e]]
          : [
              [s, 1],
              [0, e],
            ],
      cells: 12,
    };
  }
  const days = daysIn(a.year, a.month);
  const later = b.year * 12 + b.month > a.year * 12 + a.month;
  const last = later ? days : b.day;
  return { spans: [[(a.day - 1) / days, last / days]], cells: days };
}
