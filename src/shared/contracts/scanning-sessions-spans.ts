import { z } from 'zod';
import { HoursSpanSchema } from './scan-access.ts';

const DateKeySchema = z.string().refine((v) => {
  const [y = 0, m = 0, d = 0] = v.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return /^\d{4}-\d{2}-\d{2}$/.test(v) && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}, 'Use a date like 2026-12-25.');
const minutesOf = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
/** Sorted by start, none overlapping (an end at or before its start runs past midnight). */
function orderedSpans(spans: string[]): boolean {
  let prevEnd = -1;
  for (const s of spans) {
    const start = minutesOf(s);
    const end = minutesOf(s.slice(6));
    if (start < prevEnd) return false;
    prevEnd = end <= start ? end + 1440 : end;
  }
  return true;
}

/** Dated exceptions, in the session's zone: no spans is closed all day, else that date's own hours. */
export const SessionDatesSchema = z
  .record(
    DateKeySchema,
    z.array(HoursSpanSchema).max(4).refine(orderedSpans, 'Sort spans by start; none overlap.'),
  )
  .refine((dates) => Object.keys(dates).length <= 60, 'At most 60 closed dates.');
const DaySpans = z.array(HoursSpanSchema).min(1).max(4).optional();
/** When an active session scans, by the session's own clock. At least one span, none empty. */
export const SessionHoursSchema = z
  .strictObject({
    mon: DaySpans,
    tue: DaySpans,
    wed: DaySpans,
    thu: DaySpans,
    fri: DaySpans,
    sat: DaySpans,
    sun: DaySpans,
    dates: SessionDatesSchema.optional(),
  })
  .refine((hours) => {
    const { dates, ...week } = hours;
    const weekly = Object.values(week).flat();
    const spans = [...weekly, ...Object.values(dates ?? {}).flat()];
    return weekly.length > 0 && spans.every((s) => s !== undefined && s.slice(0, 5) !== s.slice(6));
  }, 'Add at least one span; start and end differ.');
export type SessionHours = z.infer<typeof SessionHoursSchema>;
