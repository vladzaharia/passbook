import { IDS } from './example-world.ts';

const PERIOD = {
  period: '2026-12',
  startMs: 1_796_112_000_000,
  endMs: 1_798_790_400_000,
  timeZone: 'America/Los_Angeles',
};
const DAYS = [
  { day: '2026-12-01', value: 12 },
  { day: '2026-12-02', value: 0 },
  { day: '2026-12-03', value: 31 },
];
const OVERVIEW = {
  orgId: IDS.org,
  ...PERIOD,
  meters: [
    { meter: 'passes_issued', kind: 'total', value: 1240 },
    { meter: 'emails', kind: 'total', value: 3105 },
    { meter: 'live_passes', kind: 'peak', value: 860 },
  ],
};
const DAILY = { orgId: IDS.org, meter: 'passes_issued', ...PERIOD, days: DAYS };

/** Usage answers: the period key is a month, not the word "period". */
export const USAGE_SEEDS: Record<string, unknown> = {
  'usage.getOrgsByIdUsage response': OVERVIEW,
  'usage.getOrgsByIdUsageDaily response': DAILY,
  'usage.getPlatformOrgsByIdUsage response': OVERVIEW,
  'usage.getPlatformOrgsByIdUsageDaily response': DAILY,
};
