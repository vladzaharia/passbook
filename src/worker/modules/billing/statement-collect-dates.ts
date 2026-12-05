import { ConflictError } from '../../platform/errors.ts';
import { localDate, localMidnight } from '../usage/periods.ts';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DUE_DAYS = 180;
const BACK_DAYS = 400;

const pad = (n: number) => String(n).padStart(2, '0');

/** The local calendar day of an instant, as YYYY-MM-DD. */
export function dayOf(ms: number, zone: string): string {
  const { y, m, d } = localDate(ms, zone);
  return `${y}-${pad(m)}-${pad(d)}`;
}

const parts = (day: string): [number, number, number] => {
  const [y, m, d] = day.split('-').map(Number);
  return [y as number, m as number, d as number];
};

/** The local midnight that starts `day` (plus `plus` days) in `zone`. */
export function midnight(day: string, zone: string, plus = 0): number {
  const [y, m, d] = parts(day);
  return localMidnight(y, m, d + plus, zone);
}

const label = (day: string, plus: number, zone: string): string => {
  const { m, d } = localDate(midnight(day, zone, plus), zone);
  return `${MONTHS[m - 1]} ${d}`;
};

const real = (day: string): boolean => {
  const [y, m, d] = parts(day);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
};

const outside = (from: string, to: string, zone: string) =>
  new ConflictError(
    `Choose a date between ${label(from, 0, zone)} and ${label(to, 0, zone)}.`,
    'STATEMENT_DATE_RANGE',
  );

/** The due date: the issue day up to 180 days later. `dueAt` is the local midnight after the due day. */
export function checkDueDate(due: string, issuedAt: number, zone: string): number {
  const from = dayOf(issuedAt, zone);
  const to = dayOf(midnight(from, zone, DUE_DAYS), zone);
  if (
    !real(due) ||
    midnight(due, zone) < midnight(from, zone) ||
    midnight(due, zone) > midnight(to, zone)
  )
    throw new ConflictError(
      `Choose a due date between ${label(from, 0, zone)} and ${label(to, 0, zone)}.`,
      'STATEMENT_DATE_RANGE',
    );
  return midnight(due, zone, 1);
}

/** A day the money moved: not in the future, not more than 400 days back, not before `notBefore`. */
export function checkPastDate(day: string, now: number, zone: string, notBefore?: string): number {
  const today = dayOf(now, zone);
  let from = dayOf(midnight(today, zone, -BACK_DAYS), zone);
  if (notBefore && midnight(notBefore, zone) > midnight(from, zone)) from = notBefore;
  if (
    !real(day) ||
    midnight(day, zone) < midnight(from, zone) ||
    midnight(day, zone) > midnight(today, zone)
  )
    throw outside(from, today, zone);
  return midnight(day, zone);
}
