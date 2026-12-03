/** The overlay terms a saved Enterprise quote stands for (10-plan.md §5a.4, A4 `Apply quote`). */
import type { MeterId, MeterTerms } from '../../catalog/types.ts';
import type { OverlayTerms } from '../../contracts/billing-overlay.ts';
import {
  ENTITLEMENT_KEYS,
  type EntitlementKey,
  presetValues,
} from '../../contracts/entitlements.ts';
import type { QuoteFigures, QuoteInput, QuoteMeter } from '../../contracts/quotes.ts';
import { COUNTS, FEATURES } from './list-equivalent.ts';

const BLOCK_METERS: readonly QuoteMeter[] = ['live_passes', 'passes_issued', 'emails'];

/** The value a feature sets when the Enterprise preset does not already have it. */
const FEATURE_VALUE: Record<string, number> = {
  'members.sync': 1,
  'audit.retentionDays': 2555,
  'account.staging': 1,
};

const registered = (key: string): key is EntitlementKey =>
  (ENTITLEMENT_KEYS as readonly string[]).includes(key);

/**
 * The terms the customer is quoted. Price, term and the three billed meters come from the quote; the other
 * meters are the Enterprise plan's own (`planMeters`). Volumes and features only raise the preset.
 */
export function quoteTerms(
  input: QuoteInput,
  figures: QuoteFigures,
  planMeters: Record<MeterId, MeterTerms>,
): OverlayTerms {
  const { terms, volumes, features } = input;
  const annual = terms.billing === 'annual';
  const preset = presetValues('enterprise');
  const values: Record<string, number> = {};
  for (const [field, key] of COUNTS) {
    if (!registered(key)) continue;
    const base = preset[key];
    if (base !== null && volumes[field] > Number(base)) values[key] = volumes[field];
  }
  for (const [field, key, meets] of FEATURES) {
    if (features[field] && registered(key) && !meets(preset[key]) && key in FEATURE_VALUE)
      values[key] = FEATURE_VALUE[key] as number;
  }
  const blocks = Object.fromEntries(
    BLOCK_METERS.map((m) => [
      m,
      {
        kind: 'blocks' as const,
        included: figures.allowances[m],
        blockSize: figures.rates[m].per,
        blockMinor: figures.rates[m].minor,
      },
    ]),
  ) as Record<QuoteMeter, MeterTerms>;
  return {
    interval: annual ? 'year' : 'month',
    priceMinor: figures.quotedMinor * (annual ? 12 : 1),
    termMonths: terms.termMonths,
    netDays: terms.netDays,
    meters: { ...planMeters, ...blocks },
    includedAddons: [],
    values,
    contract: {
      uptimePct: Number(features.uptimePct),
      credits: [],
      namedContact: features.namedContact,
    },
  };
}
