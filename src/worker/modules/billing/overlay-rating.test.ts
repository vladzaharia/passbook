import { beforeAll, describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/index.ts';
import { SIM_OVERLAY } from '../../../shared/billing/rate/fixtures/index.ts';
import { rateMonth } from '../../../shared/billing/rate/rate-month.ts';
import type { OverlayTerms } from '../../../shared/contracts/billing-overlay.ts';
import { createApp } from '../../app.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { computeOverage } from './overage.ts';
import { rateCurrentMonth } from './overage-rate.ts';
import { loadChangeContext } from './plan-change-input.ts';
import { loadPurchaseContext, previewAddonPurchase } from './service-addons.ts';

const fake = fakeAuth();
let rk: RetentionKit;
let app: ReturnType<typeof createApp>;
beforeAll(async () => {
  rk = await retentionKit();
  fake.bindSessions(rk.kit.env.DB, rk.kit.clock);
  fake.bindApiKeys(rk.kit.env, rk.kit.clock);
  app = createApp({ stores: fake.stores, clock: rk.kit.clock });
}, 30_000);

const { acceptedAt: _a, id: _i, orgId: _o, catalogVersion: _c, basePlan: _b, ...sim } = SIM_OVERLAY;
const TERMS: OverlayTerms = {
  ...sim,
  includedAddons: [],
  priceMinor: 400_000,
  values: {},
  contract: { uptimePct: null, credits: [], namedContact: false },
};

async function enterpriseOrg(terms: OverlayTerms = TERMS) {
  const { orgId } = await rk.org(['org_admin']);
  const res = await app.request(
    `/api/v1/platform/orgs/${orgId}/billing/overlay`,
    {
      method: 'POST',
      headers: {
        ...fake.platformKey({ scopes: ['platform:catalog', 'platform:billing.money'] }),
        'content-type': 'application/json',
      },
      body: JSON.stringify({ terms }),
    },
    rk.kit.env,
  );
  expect(res.status).toBe(200);
  return orgId;
}

describe('an enterprise org rates on its overlay', () => {
  it('the overage job rates the overlay price', async () => {
    const orgId = await enterpriseOrg();
    const ctx = jobCtxOf(rk.kit);
    const rated = await rateCurrentMonth(ctx, orgId);
    expect(rated?.planId).toBe('enterprise');
    expect(rated?.result.total).toBe(400_000);
    await expect(computeOverage(ctx, orgId)).resolves.not.toBeNull();
  });

  it('a yearly overlay rates on its own interval', async () => {
    const orgId = await enterpriseOrg({ ...TERMS, interval: 'year', priceMinor: 4_000_000 });
    const rated = await rateCurrentMonth(jobCtxOf(rk.kit), orgId);
    expect(rated?.result.evidence.interval).toBe('year');
  });

  it('the plan-change, add-on and event-pass inputs carry the overlay', async () => {
    const orgId = await enterpriseOrg();
    const ctx = jobCtxOf(rk.kit);
    const change = await loadChangeContext(ctx, orgId);
    expect(rateMonth(change.input).total).toBe(400_000);
    const purchase = await loadPurchaseContext(ctx, orgId);
    expect(rateMonth(purchase.input).total).toBe(400_000);
    const pass = rateMonth({ ...purchase.input, eventPasses: [{ size: 'S', attendees: 0 }] });
    expect(pass.total).toBeGreaterThanOrEqual(400_000);
    await expect(
      previewAddonPurchase(ctx, orgId, { addonId: 'no-such-addon', quantity: 1 }),
    ).rejects.not.toBeInstanceOf(RangeError);
  });

  it('a quoted contract refuses a plan change, preview and apply, with PLAN_NOT_CHANGEABLE', async () => {
    const orgId = await enterpriseOrg();
    const headers = fake.apiKey({ orgId, scopes: ['billing:write'] });
    const base = `/api/v1/orgs/${orgId}/billing/plan-change`;
    const pre = await app.request(
      `${base}/preview?plan=starter&interval=month`,
      { headers },
      rk.kit.env,
    );
    expect(pre.status).toBe(422);
    expect(((await pre.json()) as { code: string }).code).toBe('PLAN_NOT_CHANGEABLE');
    const post = await app.request(
      base,
      {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ plan: 'starter', interval: 'month' }),
      },
      rk.kit.env,
    );
    expect(post.status).toBe(422);
    expect(((await post.json()) as { code: string }).code).toBe('PLAN_NOT_CHANGEABLE');
  });
});
