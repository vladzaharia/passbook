import { describe, expect, it } from 'vitest';
import { CATALOG_V1 } from '../../catalog/v1.ts';
import { OverlayTermsSchema } from '../../contracts/billing-overlay.ts';
import {
  COST_MODEL_DEFAULT as C,
  QUOTE_GUIDE_DEFAULT as G,
  type QuoteInput,
} from '../../contracts/quotes.ts';
import { quoteFigures } from './figures.ts';
import { quoteTerms } from './terms.ts';

const input: QuoteInput = {
  customer: { orgId: null, prospect: 'Harbor Fest', budget: null, discountClass: false },
  volumes: {
    livePeak: 40_000,
    peakMonths: 6,
    issuedPerMonth: 30_000,
    emailsPerMonth: 60_000,
    scanners: 1,
    doorStaff: 1,
    teamMembers: 1,
    developerSeats: 1,
    orgs: 1,
    webAddresses: 1,
    managedIds: 1,
    apiPeakPerMinute: 600,
  },
  features: {
    uptimePct: '99.5',
    teamSync: false,
    auditSevenYears: false,
    namedContact: false,
    dpa: false,
    stagingOrgs: false,
    orgApi: false,
  },
  terms: { termMonths: 12, billing: 'monthly', netDays: 30 },
};
const meters = CATALOG_V1.plans.find((p) => p.id === 'enterprise')?.meters;
if (!meters) throw new Error('no enterprise meters');
const terms = (over: Partial<QuoteInput> = {}) => {
  const i = { ...input, ...over };
  const f = quoteFigures(CATALOG_V1, i, G, C);
  return { f, t: quoteTerms(i, f, meters) };
};

describe('quoteTerms', () => {
  it('bills monthly at the quoted price', () => {
    const { f, t } = terms();
    expect(t).toMatchObject({
      interval: 'month',
      priceMinor: f.quotedMinor,
      termMonths: 12,
      netDays: 30,
      includedAddons: [],
    });
    expect(OverlayTermsSchema.safeParse(t).success).toBe(true);
  });

  it('bills a year at twelve months', () => {
    const { f, t } = terms({ terms: { ...input.terms, billing: 'annual', termMonths: 24 } });
    expect(t).toMatchObject({ interval: 'year', priceMinor: f.quotedMinor * 12, termMonths: 24 });
  });

  it('takes the three billed meters from the figures', () => {
    const { f, t } = terms();
    for (const m of ['live_passes', 'passes_issued', 'emails'] as const)
      expect(t.meters[m]).toEqual({
        kind: 'blocks',
        included: f.allowances[m],
        blockSize: f.rates[m].per,
        blockMinor: f.rates[m].minor,
      });
  });

  it('keeps the other meters as the Enterprise plan has them', () => {
    const { t } = terms();
    for (const m of ['pass_updates', 'scans', 'api_calls', 'webhook_deliveries'] as const)
      expect(t.meters[m]).toEqual(meters[m]);
  });

  it('adds no value the Enterprise preset already has or the registry lacks', () => {
    const { t } = terms({
      volumes: { ...input.volumes, scanners: 1_000_000_000 },
      features: { ...input.features, teamSync: true, auditSevenYears: true, stagingOrgs: true },
    });
    expect(t.values).toEqual({});
  });

  it('maps uptime and the named contact', () => {
    const { t } = terms({ features: { ...input.features, uptimePct: '99.9', namedContact: true } });
    expect(t.contract).toEqual({ uptimePct: 99.9, credits: [], namedContact: true });
  });
});
