import { json, problem } from '@/web/lib/test-utils.tsx';

export const HOUR = 3_600_000;
export const NOW = Date.now();
export const API = '/api/v1/status/incidents/i1';

export const update = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  status: 'identified',
  impact: 'degraded',
  body: `Text ${id}`,
  postedAt: NOW - HOUR,
  editedAt: null,
  postedBy: 'u1',
  postedByLabel: 'Dana',
  ...over,
});

/** An open incident on scanning for two organizations, with a recent and an old update. */
export const incident = (over: Record<string, unknown> = {}) => ({
  id: 'i1',
  title: 'Scanner check-ins slow',
  note: 'Check-ins are slow.',
  component: 'scanning',
  impact: 'degraded',
  status: 'identified',
  startedAt: NOW - 30 * HOUR,
  updatedAt: NOW - HOUR,
  resolvedAt: null,
  titleEditedAt: null,
  withdrawnAt: null,
  audience: 'orgs',
  orgs: [
    { id: 'o1', name: 'Northwind Climbing' },
    { id: 'o2', name: 'Harbor Street Cinema' },
  ],
  updates: [update('u2'), update('u1', { postedAt: NOW - 30 * HOUR, postedByLabel: 'Luis' })],
  ...over,
});

export const org = (id: string, name: string) => ({
  id,
  slug: id,
  name,
  status: 'active',
  personal: false,
  createdAt: NOW,
  counts: { passes: 0, templates: 0, connections: 0, apiKeys: 0 },
  countsCapped: false,
});

export interface Call {
  method: string;
  path: string;
  body: unknown;
}

/** The incident answers its GET; every write is recorded and answered with `reply`. */
export function serve(current: unknown, reply?: (call: Call) => Response | undefined) {
  const calls: Call[] = [];
  const handle = (path: string) => (url: URL, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    if (method === 'GET') return json(current);
    const call = { method, path: url.pathname, body: JSON.parse(String(init?.body ?? 'null')) };
    calls.push(call);
    return reply?.(call) ?? json(current);
  };
  return {
    calls,
    handlers: {
      [API]: handle(API),
      [`${API}/updates`]: handle(`${API}/updates`),
      [`${API}/updates/u2`]: handle(`${API}/updates/u2`),
      [`${API}/resolve`]: handle(`${API}/resolve`),
      [`${API}/withdraw`]: handle(`${API}/withdraw`),
      '/api/v1/orgs': () =>
        json({
          items: [org('o1', 'Northwind Climbing'), org('o2', 'Harbor Street Cinema'), org('o3', 'Elm Gym')],
          nextCursor: null,
        }),
    },
  };
}

export { problem };
