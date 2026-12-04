import { type EntitlementDef, flag, level, limit } from './kinds.ts';

export const AREA_NFC = {
  nfc: level(
    ['off', 'basic', 'secure'],
    ['off', 'basic', 'basic', 'basic', 'secure', 'secure', 'secure', 'off', 'basic'],
  ),
  'nfc.tags': limit([0, 0, 1000, 5000, 20000, null, null, 0, 100]),
  'nfc.lending': flag([0, 0, 0, 1, 1, 1, 1, 0, 0]),
  'nfc.wallet': flag([0, 0, 0, 0, 1, 1, 1, 0, 0]),
} as const satisfies Record<string, EntitlementDef>;
