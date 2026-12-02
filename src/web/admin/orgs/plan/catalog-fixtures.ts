import { json } from '@/web/lib/test-utils.tsx';
import { detail } from '../../platform/catalog/test-kit.ts';

const BASE = '/api/v1/platform/catalog/versions';

const priced = (
  id: string,
  name: string,
  monthly: number | null,
  annual: number | null,
  billable = true,
) => ({
  id,
  name,
  rank: 1,
  monthlyMinor: monthly,
  annualMinor: annual,
  sellable: true,
  quoted: id === 'enterprise',
  billable,
  iconKey: null,
  meters: null,
  quoteFloorMinor: null,
});

/** Season Pass both intervals, Admit One monthly only, Stub unbilled, Enterprise by quote. */
export const catalogHandlers = () => {
  const body = {
    ...detail(1, 'published', 10),
    plans: [
      priced('standard', 'Season Pass', 14900, 149000),
      priced('starter', 'Admit One', 4900, null),
      priced('trial', 'Stub', null, null, false),
      priced('enterprise', 'Enterprise', null, null),
    ],
  };
  return {
    [BASE]: () =>
      json({
        items: [{ version: 1, status: 'published', createdAt: 1, publishedAt: 1 }],
        nextCursor: null,
      }),
    [`${BASE}/1`]: () =>
      new Response(JSON.stringify({ ...body, etag: '"v1"' }), {
        status: 200,
        headers: { 'content-type': 'application/json', etag: '"v1"' },
      }),
  };
};
