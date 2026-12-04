import { PRINT_ANY } from '../print-stock.ts';

export const LABEL_PASSES = {
  print: PRINT_ANY,
  'passes.locations': 'Location alerts',
  'passes.beacons': 'Beacon alerts',
  'passes.rolling': 'Rolling codes',
  'join.perDay': 'Join passes per day',
  'passes.changesPerDay': 'Change runs per day',
  'passes.live': 'Live passes',
  'passes.test': 'Test passes',
  'passes.issuedPerMonth': 'Passes issued per month',
  'email.perMonth': 'Emails per month',
  'passes.issuePaused': 'Issuing paused at the overage cap',
} as const;
