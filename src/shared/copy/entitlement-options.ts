import type { PassStyle } from '@/passkit/types.ts';

/** Level options by feature key and level name. */
export const LEVEL_OPTION_LABEL: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  nfc: { basic: 'Basic NFC tags', secure: 'Secure NFC tags' },
  'scanning.rules': { basic: 'Check-in', inout: 'Check-out', capacity: 'Hard limits' },
  api: { read: 'API read', full: 'API write' },
};

/** Pass styles a plan can block, by style id. */
export const PASS_STYLE_LABEL: Readonly<Record<PassStyle, string>> = {
  boardingPass: 'Boarding passes',
  coupon: 'Coupons',
  eventTicket: 'Event tickets',
  generic: 'Generic passes',
  posterGeneric: 'Poster passes',
  storeCard: 'Store cards',
};

export const ALL_CONNECTORS_LABEL = 'All connectors';

/** Why an option cannot be changed. */
export const OPTION_LOCK_TEXT = {
  base: 'always on',
  all: 'included in All connectors',
} as const;
