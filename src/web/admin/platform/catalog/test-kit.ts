import { json } from '@/web/lib/test-utils.tsx';
import { BASE_VALUES, PLANS } from './fixtures.ts';

export const detail = (version: number, status: 'draft' | 'published', templates: number) => ({
  version,
  status,
  createdAt: 1,
  publishedAt: status === 'published' ? 1 : null,
  plans: PLANS,
  planValues: { ...BASE_VALUES, starter: { ...BASE_VALUES.starter, templates } },
  addons: [],
  eventPass: {
    sizes: [],
    doorDays: 1,
    plans: [],
    doorFeaturesOf: 'standard',
    discountable: false,
    annual: false,
    iconKey: 'x',
  },
  groups: [],
  rows: [],
  switches: {},
  terms: {
    overageCap: { default: 'next_plan_price', alertsPct: [] },
    discountClass: { pct: 0, onPlan: true, onAddons: true, onExtras: false, withAnnual: false },
    hold: { months: 1, undoDays: 1 },
  },
});

export const versionResponse = (
  version: number,
  status: 'draft' | 'published',
  templates: number,
) =>
  new Response(JSON.stringify({ ...detail(version, status, templates), etag: `"v${version}"` }), {
    status: 200,
    headers: { 'content-type': 'application/json', etag: `"v${version}"` },
  });

export const BASE = '/api/v1/platform/catalog/versions';
export const handlers = {
  [BASE]: () =>
    json({
      items: [
        { version: 2, status: 'draft', createdAt: 2, publishedAt: null },
        { version: 1, status: 'published', createdAt: 1, publishedAt: 1 },
      ],
      nextCursor: null,
    }),
  [`${BASE}/2`]: () => versionResponse(2, 'draft', 12),
  [`${BASE}/1`]: () => versionResponse(1, 'published', 10),
};
