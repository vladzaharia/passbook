import { OVERLAY } from './example-seeds-overlay.ts';
import { IDS } from './example-world.ts';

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

const WHO = { at: 1796112000000, by: 'Priya Nair' };

const QUOTE = {
  id: '019a1b2c-3d4e-7f50-8a61-b2c3d4e5f607',
  revision: 1,
  status: 'draft',
  customer: { orgId: null, orgName: null, prospect: 'Ridgeline Climbing Gyms' },
  input: INPUT,
  figures: FIGURES,
  quotedMinor: 300000,
  suggestedMinor: 300000,
  note: 'Pilot pricing through March.',
  catalogVersion: 7,
  zone: 'America/Los_Angeles',
  expiresOn: '2026-12-31',
  expiresAt: 1798790400000,
  created: WHO,
  updated: WHO,
  sent: null,
  accepted: null,
  expired: null,
};

const SUMMARY = {
  id: QUOTE.id,
  status: 'draft',
  customer: QUOTE.customer,
  suggestedMinor: 300000,
  quotedMinor: 300000,
  marginPct: 93.8,
  expiresOn: '2026-12-31',
  updatedAt: 1796112000000,
};

export const QUOTE_SEEDS: Record<string, unknown> = {
  'billing.postPlatformBillingQuotesEstimate request': INPUT,
  'billing.postPlatformBillingQuotesEstimate response': FIGURES,
  'billing.postPlatformBillingQuotes request': {
    input: INPUT,
    note: 'Pilot pricing through March.',
    expiresOn: '2026-12-31',
  },
  'billing.postPlatformBillingQuotes response': QUOTE,
  'billing.getPlatformBillingQuotes response': { items: [SUMMARY], nextCursor: null },
  'billing.getPlatformBillingQuotesById response': QUOTE,
  'billing.patchPlatformBillingQuotesById request': { revision: 1, expiresOn: '2027-01-15' },
  'billing.patchPlatformBillingQuotesById response': {
    ...QUOTE,
    revision: 2,
    expiresOn: '2027-01-15',
  },
  'billing.postPlatformBillingQuotesByIdSend request': { revision: 2 },
  'billing.postPlatformBillingQuotesByIdSend response': {
    ...QUOTE,
    revision: 3,
    status: 'sent',
    sent: WHO,
  },
  'billing.postPlatformBillingQuotesByIdExpire request': { revision: 3 },
  'billing.postPlatformBillingQuotesByIdExpire response': {
    ...QUOTE,
    revision: 4,
    status: 'expired',
    expired: WHO,
  },
  'billing.postPlatformBillingQuotesByIdAccept request': {
    orgId: IDS.org,
    note: 'Pilot pricing through March.',
  },
  'billing.postPlatformBillingQuotesByIdAccept response': {
    quote: {
      ...QUOTE,
      revision: 4,
      status: 'accepted',
      customer: {
        orgId: IDS.org,
        orgName: 'Ridgeline Climbing Gyms',
        prospect: 'Ridgeline Climbing Gyms',
      },
      sent: WHO,
      accepted: { ...WHO, overlayId: OVERLAY.id },
    },
    overlay: { ...OVERLAY, projection: 'pending' },
  },
};
