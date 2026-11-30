import { PRINT_ANY } from '../print-stock.ts';

export const LABEL_PASSES = {
  print: PRINT_ANY,
  'passes.locations': 'Location alerts',
  'passes.beacons': 'Beacon alerts',
  'join.perDay': 'Join passes per day',
  'passes.changesPerDay': 'Change runs per day',
  'passes.live': 'Live passes',
  'passes.test': 'Test passes',
} as const;
