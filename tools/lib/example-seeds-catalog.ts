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

const DETAIL = {
  ...CATALOG,
  status: 'published',
  planValues: { starter: { 'passes.live': '500' } },
  switches: { autoUp: { on: true, listed: false, plans: ['starter'] } },
};
const DRAFT = {
  ...DETAIL,
  version: 2,
  status: 'draft',
  publishedAt: null,
  etag: '"9f3c1a7e52b84d60a1c3e7f0"',
};

const RUN = {
  runId: '0193a1b2-7c00-7000-8000-0000000000e1',
  version: 3,
  kind: 'publish',
  status: 'running',
  movePrices: 'none',
  noticeDays: 14,
  presetsTotal: 8,
  presetsDone: 2,
  current: 'season',
  orgsMoved: 41,
  notices: 6,
  errorCode: null,
  startedAt: 1796090000000,
  finishedAt: null,
};

export const CATALOG_SEEDS: Record<string, unknown> = {
  'catalog.getCatalog response': CATALOG,
  'catalog.getPlatformCatalogVersionsById response': {
    ...DETAIL,
    etag: '"9f3c1a7e52b84d60a1c3e7f0"',
  },
  'catalog.postPlatformCatalogVersions response': DRAFT,
  'catalog.patchPlatformCatalogVersionsById response': DRAFT,
  'catalog.patchPlatformCatalogVersionsById request': {
    plans: { starter: { monthlyMinor: 4900 } },
    rows: [{ ord: 0, cells: { starter: { kind: 'count', value: 750 } } }],
  },
  'catalog.postPlatformCatalogVersionsByIdValidate response': {
    version: 2,
    valid: false,
    violations: [
      {
        rule: 'annual-ten-times',
        severity: 'warning',
        message: 'Annual price is not ten times the monthly price.',
      },
    ],
  },
  'catalog.postPlatformCatalogVersionsByIdPublish request': { movePrices: 'none', noticeDays: 14 },
  'catalog.postPlatformCatalogVersionsByIdPublish response': RUN,
  'catalog.postPlatformCatalogVersionsByIdRetire response': {
    ...RUN,
    kind: 'retire',
    status: 'done',
    presetsTotal: 0,
    presetsDone: 0,
    current: null,
    orgsMoved: 0,
    notices: 0,
    finishedAt: 1796090001000,
  },
  'catalog.getPlatformCatalogVersionsByIdPublishStatus response': RUN,
};
