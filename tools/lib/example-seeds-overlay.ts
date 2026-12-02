import { IDS } from './example-world.ts';

const MB = { kind: 'agreed' } as const;
const TERMS = {
  interval: 'month',
  priceMinor: 250_000,
  termMonths: 12,
  netDays: 30,
  meters: {
    live_passes: { kind: 'blocks', included: 75_000, blockSize: 100, blockMinor: 100 },
    passes_issued: { kind: 'blocks', included: 300_000, blockSize: 100, blockMinor: 20 },
    emails: MB,
    pass_updates: MB,
    scans: MB,
    api_calls: MB,
    webhook_deliveries: MB,
  },
  includedAddons: [{ addonId: 'extra-scanners', quantity: 4 }],
  values: { 'ai.credits': 5000 },
  contract: {
    uptimePct: 99.9,
    credits: [{ belowPct: 99.9, creditPct: 10 }],
    namedContact: true,
  },
};
export const OVERLAY = {
  id: IDS.pass as string,
  orgId: IDS.org as string,
  catalogVersion: 3,
  basePlan: 'enterprise',
  subscriptionId: IDS.template as string,
  terms: TERMS,
  note: null,
  acceptedAt: 1_796_112_000_000,
};

/** Enterprise custom plan answers: the sampler would fill the terms with arbitrary numbers. */
export const OVERLAY_SEEDS: Record<string, unknown> = {
  'billing.getPlatformOrgsByIdBillingOverlay response': OVERLAY,
  'billing.postPlatformOrgsByIdBillingOverlay request': { terms: TERMS },
  'billing.postPlatformOrgsByIdBillingOverlay response': { ...OVERLAY, projection: 'pending' },
};
