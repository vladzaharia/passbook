/** Enterprise guide figures: worked from the real maths, so the example adds up. */
const INPUT = {
  customer: {
    orgId: null,
    prospect: 'Ridgeline Climbing Gyms',
    budget: {
      lowMinor: 300000,
      highMinor: 450000,
    },
    discountClass: false,
  },
  volumes: {
    livePeak: 40000,
    peakMonths: 6,
    issuedPerMonth: 30000,
    emailsPerMonth: 60000,
    scanners: 40,
    doorStaff: 200,
    teamMembers: 30,
    developerSeats: 5,
    orgs: 1,
    webAddresses: 1,
    managedIds: 1,
    apiPeakPerMinute: 600,
  },
  features: {
    uptimePct: '99.9',
    teamSync: true,
    auditSevenYears: false,
    namedContact: true,
    dpa: true,
    stagingOrgs: false,
    orgApi: false,
  },
  terms: {
    termMonths: 24,
    billing: 'annual',
    netDays: 30,
  },
};

const FIGURES = {
  cost: {
    totalMinor: 18650,
    lines: [
      {
        line: 'live_passes',
        minor: 348,
      },
      {
        line: 'emails',
        minor: 2100,
      },
      {
        line: 'scanners',
        minor: 160,
      },
      {
        line: 'support',
        minor: 16000,
      },
      {
        line: 'payment',
        minor: 42,
      },
    ],
  },
  floorMinor: 250000,
  listEquivalent: {
    plan: 'business',
    totalMinor: 65700,
    addons: [
      {
        id: 'managed-pass-type-id',
        quantity: 1,
      },
      {
        id: 'team-sync',
        quantity: 1,
      },
    ],
  },
  valueMinor: 133665,
  suggestedMinor: 300000,
  quotedMinor: 300000,
  rates: {
    live_passes: {
      per: 100,
      minor: 100,
    },
    passes_issued: {
      per: 100,
      minor: 60,
    },
    emails: {
      per: 1000,
      minor: 117,
    },
  },
  rateFloors: {
    live_passes: {
      per: 100,
      minor: 6,
    },
    passes_issued: {
      per: 100,
      minor: 0,
    },
    emails: {
      per: 1000,
      minor: 117,
    },
  },
  allowances: {
    live_passes: 50000,
    passes_issued: 40000,
    emails: 80000,
  },
  marginPct: {
    suggested: 93.8,
    quoted: 93.8,
  },
  flags: {
    belowFloor: false,
    belowBudget: false,
    marginTooLow: false,
  },
};

export const QUOTE_SEEDS: Record<string, unknown> = {
  'billing.postPlatformBillingQuotesEstimate request': INPUT,
  'billing.postPlatformBillingQuotesEstimate response': FIGURES,
};
