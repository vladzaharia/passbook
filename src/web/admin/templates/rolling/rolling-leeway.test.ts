import { expect, it } from 'vitest';
import { cadenceFor, formatSpan, leewaySteps } from './rolling-leeway.ts';

it('gives Google at least two minutes of leeway', () => {
  expect([60, 300, 600, 1800].map(leewaySteps)).toEqual([2, 1, 1, 1]);
});

it.each([
  [60, '1 min', '3 min'],
  [300, '5 min', '10 min'],
  [600, '10 min', '20 min'],
  [1800, '30 min', '1 h'],
])('Google every %i s works up to the D10 table', (interval, every, upTo) => {
  const c = cadenceFor('google', interval);
  expect(formatSpan(c.periodS)).toBe(every);
  expect(formatSpan(c.worksUpToS)).toBe(upTo);
});

it.each([60, 300, 600, 1800])('Apple at %i s turns every 30 min and works up to 90 min', (i) => {
  const c = cadenceFor('apple', i);
  expect(c).toEqual({ periodS: 1800, acceptedSteps: 3, worksUpToS: 5400 });
  expect(formatSpan(c.worksUpToS)).toBe('90 min');
});

it('formats whole hours from an hour up and minutes otherwise', () => {
  expect(formatSpan(3600)).toBe('1 h');
  expect(formatSpan(7200)).toBe('2 h');
  expect(formatSpan(5400)).toBe('90 min');
  expect(formatSpan(60)).toBe('1 min');
});
