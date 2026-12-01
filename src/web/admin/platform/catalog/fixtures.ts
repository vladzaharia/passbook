import type { CatalogDraft } from './queries.ts';

type Plan = CatalogDraft['plans'][number];
const plan = (
  id: string,
  name: string,
  rank: number | null,
  iconKey: string | null = null,
): Plan => ({
  id,
  name,
  rank,
  monthlyMinor: null,
  annualMinor: null,
  sellable: true,
  quoted: false,
  billable: true,
  iconKey,
  meters: null,
  quoteFloorMinor: null,
});

/** Three ladder plans in the wrong array order, one off the ladder. */
export const PLANS: Plan[] = [
  plan('standard', 'Season Pass', 2, 'standard-icon'),
  plan('starter', 'Admit One', 1),
  plan('legacy', 'Legacy', null),
  plan('trial', 'Stub', 0),
];

type Values = CatalogDraft['planValues'];

/** templates: number, unlimited, none; wallet.google: flag; brand.mark: level; domains missing on trial. */
export const BASE_VALUES: Values = {
  trial: { templates: 3, 'wallet.google': 0, 'brand.mark': 'full' },
  starter: { templates: 10, domains: 1, 'wallet.google': 1, 'brand.mark': 'quiet' },
  standard: { templates: null, domains: 3, 'wallet.google': 1, 'brand.mark': 'none' },
  legacy: { templates: 1 },
};

export const draftOf = (planValues: Values = BASE_VALUES): CatalogDraft =>
  ({ plans: PLANS, planValues }) as unknown as CatalogDraft;
