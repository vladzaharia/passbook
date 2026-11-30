import { expect, it } from 'vitest';
import { fakeAuth } from '../../test/helpers/fake-auth.ts';
import { createApp } from './app.ts';
import { moneyOf } from './platform/sign-in-guard.ts';

// Every non-GET route of the billing and catalog areas, with how it treats money. A new route fails here until
// it is classified: `money` moves or commits money (a step-up session, `billing:write`, or `platform:billing.money`);
// `none` only edits drafts or reads state.
const MONEY_CLASS: Record<string, 'money' | 'none'> = {
  'POST /api/v1/platform/orgs/:id/billing/plan': 'money',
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
