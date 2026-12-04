import { addDays, localDate } from '../../zoned.ts';

const pad = (n: number): string => String(n).padStart(2, '0');

/** The local date `months` after `at` in the org zone, clamped to the month's last day. */
export const holdEnd = (at: number, zone: string, months: number): string => {
  const [y = 0, m = 1, d = 1] = localDate(at, zone).split('-').map(Number);
  const total = y * 12 + (m - 1) + months;
  const ty = Math.floor(total / 12);
  const tm = total % 12;
  const first = `${ty}-${pad(tm + 1)}-01`;
  const last = Number(
    addDays(`${tm === 11 ? ty + 1 : ty}-${pad(tm === 11 ? 1 : tm + 2)}-01`, -1).slice(8),
  );
  return `${first.slice(0, 8)}${pad(Math.min(d, last))}`;
};
