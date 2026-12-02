import { beforeAll, describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/index.ts';
import type { QuoteFigures, QuoteInput } from '../../../shared/contracts/quotes.ts';
import { QUOTE_GUIDE_DEFAULT } from '../../../shared/contracts/quotes.ts';
import { createApp } from '../../app.ts';
import { run } from '../../platform/db.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { clearSettingsCache } from '../settings/service.ts';

const fake = fakeAuth();
let rk: RetentionKit;
let app: ReturnType<typeof createApp>;
beforeAll(async () => {
  rk = await retentionKit();
  fake.bindSessions(rk.kit.env.DB, rk.kit.clock);
  fake.bindApiKeys(rk.kit.env, rk.kit.clock);
  app = createApp({ stores: fake.stores, clock: rk.kit.clock });
}, 30_000);

const PATH = '/api/v1/platform/billing/quotes/estimate';
const key = () => fake.platformKey({ scopes: ['platform:catalog', 'platform:billing.money'] });
const post = (headers: Record<string, string>, body: unknown) =>
  app.request(
    PATH,
    {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    },
    rk.kit.env,
  );

const INPUT: QuoteInput = {
  customer: { orgId: null, prospect: 'Harbor Fest', budget: null, discountClass: false },
  volumes: {
    livePeak: 40_000,
    peakMonths: 6,
    issuedPerMonth: 30_000,
    emailsPerMonth: 60_000,
    scanners: 40,
    doorStaff: 200,
    teamMembers: 30,
    developerSeats: 5,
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

describe('POST /platform/billing/quotes/estimate', () => {
  it('works out the guide figures on the published catalog and saves nothing', async () => {
    const res = await post(await key(), INPUT);
    expect(res.status).toBe(200);
    const f = (await res.json()) as QuoteFigures;
    expect(f.listEquivalent).toMatchObject({ plan: 'business', totalMinor: 60_800 });
    expect(f).toMatchObject({ floorMinor: 250_000, suggestedMinor: 250_000, quotedMinor: 250_000 });
  });

  it('reads the platform guide', async () => {
    const guide = { ...QUOTE_GUIDE_DEFAULT, floorMinMinor: 400_000 };
    await run(
      rk.kit.env.DB,
      `INSERT INTO settings (scope, key, value, updated_by, updated_at) VALUES ('platform', 'billing.quoteGuide', ?, NULL, 1)
       ON CONFLICT (scope, key) DO UPDATE SET value = excluded.value`,
      [JSON.stringify(guide)],
    );
    clearSettingsCache(rk.kit.env.DB);
    try {
      const f = (await (await post(await key(), INPUT)).json()) as QuoteFigures;
      expect(f.floorMinor).toBe(400_000);
    } finally {
      await run(
        rk.kit.env.DB,
        "DELETE FROM settings WHERE scope = 'platform' AND key = 'billing.quoteGuide'",
      );
      clearSettingsCache(rk.kit.env.DB);
    }
  });

  it('refuses a customer that names both an organization and a prospect', async () => {
    const body = { ...INPUT, customer: { ...INPUT.customer, orgId: rk.kit.org.id } };
    expect((await post(await key(), body)).status).toBe(422);
  });

  it('refuses a key without platform:catalog and a tenant user', async () => {
    const other = await fake.platformKey({ scopes: ['platform:billing'] });
    expect((await post(other, INPUT)).status).toBe(403);
    const o = await rk.org(['org_admin']);
    expect((await post(fake.user(o.userId), INPUT)).status).toBe(403);
  });
});
