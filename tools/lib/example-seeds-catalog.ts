/** Catalog answers: ids, icon keys and cells the sampler would fill with the bare field name. */
const PLANS = [
  {
    id: 'starter',
    name: 'Admit One',
    rank: 1,
    monthlyMinor: 3900,
    annualMinor: 39000,
    sellable: true,
    quoted: false,
    billable: true,
    iconKey: 'starter',
    meters: { live: { kind: 'hard', included: 500 } },
  },
];
const ADDONS = [
  {
    id: 'extra-scanners',
    name: 'Extra scanners',
    kind: 'pack',
    grants: [{ key: 'scanners', add: 5 }],
    includedFrom: 'standard',
    requires: [],
    discountable: true,
    sellable: true,
    listed: true,
    perUnit: false,
    iconKey: 'scanner',
    plans: { starter: { priceMinor: 1900 } },
  },
];
const EVENT_PASS = {
  sizes: [
    {
      id: 'small',
      priceMinor: 4900,
      attendees: 100,
      scanners: 2,
      staff: 5,
      emails: 500,
      extraPer100Minor: 900,
    },
  ],
  doorDays: 10,
  plans: ['starter', 'standard'],
  doorFeaturesOf: 'business',
  discountable: true,
  annual: false,
  iconKey: 'several-events-or-dates-on-one-pass',
};
const GROUPS = [{ id: 'use', label: 'What the plan includes each month', iconKey: 'area-use' }];
const ROWS = [
  {
    group: 'use',
    label: 'Live passes',
    iconKey: 'live-passes',
    cells: { starter: { kind: 'number', value: 500 } },
    listed: true,
  },
];
const CATALOG = {
  version: 1,
  currency: 'USD',
  plans: PLANS,
  addons: ADDONS,
  eventPass: EVENT_PASS,
  groups: GROUPS,
  rows: ROWS,
};

export const CATALOG_SEEDS: Record<string, unknown> = {
  'catalog.getCatalog response': CATALOG,
  'catalog.getPlatformCatalogVersionsById response': {
    ...CATALOG,
    status: 'published',
    planValues: { starter: { 'passes.live': '500' } },
    switches: { autoUp: { on: true, listed: false, plans: ['starter'] } },
  },
};
