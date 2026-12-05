import type { Catalog, Cell, LadderPlanId, PricingRow } from '@/shared/catalog/types.ts';
import { LADDER } from '@/shared/catalog/types.ts';
import { presetValues } from '@/shared/contracts/entitlements.ts';
import { planFacts } from '@/shared/plan-facts.ts';
import { LIVE_CODE_MARKETING } from './livecode-copy.ts';

const cell = (on: boolean): Cell => ({ kind: on ? 'yes' : 'no' });
const cells = (on: (f: ReturnType<typeof planFacts>) => boolean): Record<LadderPlanId, Cell> =>
  Object.fromEntries(LADDER.map((id) => [id, cell(on(planFacts(presetValues(id))))])) as Record<
    LadderPlanId,
    Cell
  >;

/** The LiveCode rows, read from each plan's entitlements so an edit to a plan shows without a copy change. */
export const liveCodeRows = (): PricingRow[] => [
  {
    group: 'door',
    label: LIVE_CODE_MARKETING.name,
    iconKey: 'live-code',
    cells: cells((f) => f.liveCode !== 'none'),
    listed: true,
  },
  {
    group: 'brand',
    label: `Branded ${LIVE_CODE_MARKETING.name}`,
    iconKey: 'live-code',
    cells: cells((f) => f.liveCode === 'brand'),
    listed: true,
  },
];

/** The catalog with the LiveCode rows added once. */
export const withLiveCodeRows = (c: Catalog): Catalog => {
  const have = new Set(c.rows.map((r) => r.label));
  const add = liveCodeRows().filter((r) => !have.has(r.label));
  return add.length ? { ...c, rows: [...c.rows, ...add] } : c;
};
