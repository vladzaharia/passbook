import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { fakeAuth } from '../../test/helpers/fake-auth.ts';
import { createApp } from './app.ts';
import type { AppEnv } from './platform/env.ts';
import { moneyOf } from './platform/sign-in-guard.ts';

// Every non-GET route of the billing and catalog areas, with how it treats money. A new route fails here until
// it is classified: `money` moves or commits money (a step-up session, `billing:write`, or `platform:billing.money`);
// `none` only edits drafts or reads state.
const MONEY_CLASS: Record<string, 'money' | 'none'> = {
  'PATCH /api/v1/platform/catalog/versions/:id': 'none',
  'POST /api/v1/platform/catalog/versions': 'none',
  'POST /api/v1/platform/catalog/versions/:id/validate': 'none',
  'POST /api/v1/platform/billing/linkage/:id/combine': 'money',
  'POST /api/v1/platform/billing/linkage/:id/dismiss': 'money',
  'POST /api/v1/platform/orgs/:id/billing/plan': 'money',
  'POST /api/v1/platform/orgs/:id/billing/overlay': 'money',
  'POST /api/v1/platform/billing/quotes': 'money',
  'POST /api/v1/platform/billing/quotes/estimate': 'money',
  'PATCH /api/v1/platform/billing/quotes/:id': 'money',
  'POST /api/v1/platform/billing/quotes/:id/send': 'money',
  'POST /api/v1/platform/billing/quotes/:id/accept': 'money',
  'POST /api/v1/platform/billing/quotes/:id/expire': 'money',
  'POST /api/v1/platform/orgs/:id/billing/credits': 'money',
  'POST /api/v1/platform/orgs/:id/billing/credits/:creditId/revoke': 'money',
  'POST /api/v1/platform/billing/statements/:sid/approve': 'money',
  'POST /api/v1/platform/billing/statements/:sid/rerate': 'money',
  'POST /api/v1/platform/billing/statements/:sid/issue': 'money',
  'POST /api/v1/platform/billing/statements/:sid/void': 'money',
  'POST /api/v1/platform/billing/statements/:sid/reissue': 'money',
  'POST /api/v1/platform/billing/statements/:sid/mark-invoiced': 'money',
  'POST /api/v1/platform/billing/statements/:sid/mark-paid': 'money',
  'POST /api/v1/platform/billing/statements/:sid/mark-failed': 'money',
  'POST /api/v1/platform/billing/statements/:sid/write-off': 'money',
  'POST /api/v1/platform/billing/statements/:sid/refund': 'money',
  'POST /api/v1/orgs/:id/billing/plan-change': 'money',
  'POST /api/v1/orgs/:id/billing/plan-change/undo': 'money',
  'DELETE /api/v1/orgs/:id/billing/scheduled-change': 'money',
  'POST /api/v1/orgs/:id/billing/close': 'money',
  'PUT /api/v1/orgs/:id/billing/overage-cap': 'money',
  'POST /api/v1/platform/catalog/versions/:id/publish': 'money',
  'POST /api/v1/platform/catalog/versions/:id/publish/cancel': 'money',
  'POST /api/v1/platform/catalog/versions/:id/retire': 'money',
  'POST /api/v1/platform/orgs/:id/billing/event-passes/:pid/start': 'money',
  'POST /api/v1/orgs/:id/billing/event-passes': 'money',
  'POST /api/v1/orgs/:id/billing/purchases/preview': 'money',
  'POST /api/v1/orgs/:id/billing/purchases': 'money',
  'DELETE /api/v1/orgs/:id/billing/purchases/:pid': 'money',
};

const AREA =
  /^\/api\/v1\/(?:platform\/)?(?:billing|catalog)(?:\/|$)|^\/api\/v1\/(?:platform\/)?orgs\/:id\/billing(?:\/|$)/;

it('classifies every non-GET billing and catalog route, and flags the money ones', () => {
  const app = createApp({ stores: fakeAuth().stores });
  const found = new Map<string, boolean>();
  for (const r of app.routes) {
    if (['GET', 'HEAD', 'OPTIONS', 'ALL'].includes(r.method)) continue;
    if (!AREA.test(r.path)) continue;
    const key = `${r.method} ${r.path}`;
    found.set(key, !!found.get(key) || !!moneyOf(r.handler));
  }
  const keys = [...found.keys()].sort();
  expect(keys).toEqual(Object.keys(MONEY_CLASS).sort());
  for (const [key, flagged] of found) expect(flagged, key).toBe(MONEY_CLASS[key] === 'money');
});

it('x-money in the OpenAPI document equals moneyOf for every route', async () => {
  const fake = fakeAuth();
  const app = createApp({ stores: fake.stores });
  const res = await app.request('/api/v1/openapi.json', { headers: fake.admin() }, env as AppEnv);
  const doc = (await res.json()) as {
    paths: Record<string, Record<string, { 'x-money'?: unknown }>>;
  };
  const documented = new Set<string>();
  for (const [path, item] of Object.entries(doc.paths))
    for (const [method, op] of Object.entries(item))
      if (op['x-money'])
        documented.add(`${method.toUpperCase()} ${path.replace(/\{([^}]+)\}/g, ':$1')}`);
  const flagged = new Set<string>();
  for (const r of app.routes)
    if (r.method !== 'ALL' && moneyOf(r.handler)) flagged.add(`${r.method} ${r.path}`);
  expect([...documented].sort()).toEqual([...flagged].sort());
});
