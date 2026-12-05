import { describe, expect, it } from 'vitest';
import { checkDueDate, checkPastDate, dayOf } from './statement-collect-dates.ts';

const LA = 'America/Los_Angeles';
const SYD = 'Australia/Sydney';
const utc = (y: number, m: number, d: number, h = 0) => Date.UTC(y, m - 1, d, h);

describe('due date', () => {
  it('is due at the local midnight after the due day, across the Los Angeles spring-forward', () => {
    const issued = utc(2028, 3, 1, 20);
    expect(checkDueDate('2028-03-11', issued, LA)).toBe(utc(2028, 3, 12, 8));
    expect(checkDueDate('2028-03-12', issued, LA)).toBe(utc(2028, 3, 13, 7));
  });

  it('is due at the local midnight after the due day, across the Sydney fall-back', () => {
    const issued = utc(2028, 3, 20, 0);
    expect(checkDueDate('2028-04-01', issued, SYD)).toBe(utc(2028, 4, 1, 13));
    expect(checkDueDate('2028-04-02', issued, SYD)).toBe(utc(2028, 4, 2, 14));
  });

  it('runs from the issue day in the zone to 180 days after it', () => {
    const issued = utc(2028, 3, 2, 3);
    expect(dayOf(issued, LA)).toBe('2028-03-01');
    expect(() => checkDueDate('2028-03-01', issued, LA)).not.toThrow();
    expect(() => checkDueDate('2028-02-29', issued, LA)).toThrow(
      /Choose a due date between Mar 1 and Aug 28\./,
    );
    expect(() => checkDueDate('2028-08-28', issued, LA)).not.toThrow();
    expect(() => checkDueDate('2028-08-29', issued, LA)).toThrow(/Aug 28/);
    expect(() => checkDueDate('2028-02-30', issued, LA)).toThrow(/Choose a due date/);
  });
});

describe('past date', () => {
  it('stops at today in the statement zone, which differs from UTC', () => {
    const laNow = utc(2028, 3, 13, 3);
    expect(() => checkPastDate('2028-03-12', laNow, LA)).not.toThrow();
    expect(() => checkPastDate('2028-03-13', laNow, LA)).toThrow(
      /Choose a date between .* and Mar 12\./,
    );
    const sydNow = utc(2028, 4, 1, 20);
    expect(() => checkPastDate('2028-04-02', sydNow, SYD)).not.toThrow();
    expect(() => checkPastDate('2028-04-03', sydNow, SYD)).toThrow(/Apr 2\./);
  });

  it('reaches 400 days back, and no further back than the floor given', () => {
    const now = utc(2028, 6, 15, 12);
    expect(() => checkPastDate('2027-05-12', now, LA)).not.toThrow();
    expect(() => checkPastDate('2027-05-11', now, LA)).toThrow();
    expect(() => checkPastDate('2028-06-01', now, LA, '2028-06-02')).toThrow(/Jun 2 and Jun 15/);
    expect(checkPastDate('2028-06-02', now, LA, '2028-06-02')).toBe(utc(2028, 6, 2, 7));
  });
});
