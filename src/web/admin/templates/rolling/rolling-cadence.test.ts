import { expect, it } from 'vitest';
import { ROLLING_INTERVALS, rollingLeewaySteps, rollingWorksUpToS } from '@/shared/rolling-code.ts';
import { cadenceFor, formatInterval } from './rolling-cadence.ts';

it.each(ROLLING_INTERVALS)('Google at %i s accepts the shared leeway either side', (i) => {
  const l = rollingLeewaySteps(i);
  expect(cadenceFor('google', i)).toEqual({
    periodS: i,
    pastSteps: l,
    futureSteps: l,
    worksUpToS: rollingWorksUpToS(i),
  });
});

it.each(ROLLING_INTERVALS)('Apple at %i s refreshes every 30 min and accepts 90 min back', (i) => {
  expect(cadenceFor('apple', i)).toEqual({
    periodS: Math.max(i, 1800),
    pastSteps: 2,
    futureSteps: 0,
    worksUpToS: 5400,
  });
});

it('formats whole hours as hours and the rest as minutes', () => {
  expect([60, 300, 3600, 5400].map(formatInterval)).toEqual(['1 min', '5 min', '1 h', '90 min']);
});
