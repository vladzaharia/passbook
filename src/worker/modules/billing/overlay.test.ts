import { beforeAll, describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/index.ts';
import { holdEnd } from '../../../shared/billing/preview/hold.ts';
import { SIM_OVERLAY } from '../../../shared/billing/rate/fixtures/index.ts';
import { rateMonth } from '../../../shared/billing/rate/rate-month.ts';
import { CATALOG_V1 as catalog } from '../../../shared/catalog/v1.ts';
import type { OverlayDto, OverlayTerms } from '../../../shared/contracts/billing-overlay.ts';
import { localDate, startOfDay } from '../../../shared/zoned.ts';
import { createApp } from '../../app.ts';
import { all, first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { projectOrg } from './projection.ts';
import { activeOverlay, writeOverlay } from './repo-overlay.ts';
import { overlayOf } from './service-overlay.ts';

const fake = fakeAuth();
let rk: RetentionKit;
let app: ReturnType<typeof createApp>;
beforeAll(async () => {
  rk = await retentionKit();
  fake.bindSessions(rk.kit.env.DB, rk.kit.clock);
  fake.bindApiKeys(rk.kit.env, rk.kit.clock);
  app = createApp({ stores: fake.stores, clock: rk.kit.clock });
}, 30_000);

const db = () => rk.kit.env.DB;
const key = () => fake.platformKey({ scopes: ['platform:catalog', 'platform:billing.money'] });
const path = (orgId: string) => `/api/v1/platform/orgs/${orgId}/billing/overlay`;
const call = (method: string, orgId: string, headers: Record<string, string>, body?: unknown) =>
  app.request(
    path(orgId),
    {
      method,
      headers: {
        ...headers,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    rk.kit.env,
  );

const { acceptedAt: _a, id: _i, orgId: _o, catalogVersion: _c, basePlan: _b, ...sim } = SIM_OVERLAY;
const TERMS: OverlayTerms = {
  ...sim,
  includedAddons: [...sim.includedAddons],
  values: { 'ai.credits': 5000 },
  contract: { uptimePct: 99.9, credits: [{ belowPct: 99.9, creditPct: 10 }], namedContact: true },
};

const accept = async (orgId: string, body: unknown = { terms: TERMS }) =>
  call('POST', orgId, key(), body);
const subs = (orgId: string) =>
  all<{ id: string; status: string; plan_id: string }>(
    db(),
    'SELECT id, status, plan_id FROM billing_subscriptions WHERE org_id = ?',
    [orgId],
  );
const credits = async (orgId: string) => {
  const row = await first<{ value: string }>(
    db(),
    "SELECT value FROM org_entitlement_values WHERE org_id = ? AND key = 'ai.credits'",
    [orgId],
  );
  return row ? JSON.parse(row.value) : undefined;
};

describe('enterprise overlay', () => {
  it('stores the terms and reads them back', async () => {
    const { orgId } = await rk.org(['org_admin']);
    expect((await call('GET', orgId, key())).status).toBe(404);
    const res = await accept(orgId);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { projection: string }).projection).toBe('pending');
    const back = (await (await call('GET', orgId, key())).json()) as OverlayDto;
    expect(back).toMatchObject({ orgId, basePlan: 'enterprise', terms: TERMS });
    expect(back.terms.contract).toEqual(TERMS.contract);
  });

  it('projects its values through the grant layer', async () => {
    const { orgId } = await rk.org(['org_admin']);
    expect((await accept(orgId)).status).toBe(200);
    await projectOrg(jobCtxOf(rk.kit), orgId);
    expect(await credits(orgId)).toBe(5000);
    const grant = await first<{ source_id: string; source: string }>(
      db(),
      "SELECT source, source_id FROM org_entitlement_grants WHERE org_id = ? AND key = 'ai.credits'",
      [orgId],
    );
    expect(grant?.source).toBe('pack');
    expect(grant?.source_id).toMatch(/^overlay:/);
  });

  it('is rated on the overlay meters', async () => {
    const { orgId } = await rk.org(['org_admin']);
    await accept(orgId);
    const row = await activeOverlay(db(), orgId);
    expect(row).not.toBeNull();
    const r = rateMonth({
      catalog,
      plan: 'enterprise',
      overlay: overlayOf(row!),
      interval: 'month',
      days: 31,
      usage: { live_passes: 100_000, passes_issued: 0, emails: 0 },
    });
    expect(r.total).toBe(250_000 + 25_000);
  });

  it('accepts the same terms twice into one subscription', async () => {
    const { orgId } = await rk.org(['org_admin']);
    const a = (await (await accept(orgId)).json()) as OverlayDto;
    const b = (await (await accept(orgId)).json()) as OverlayDto;
    expect(b.id).toBe(a.id);
    const active = (await subs(orgId)).filter((s) => s.status === 'active');
    expect(active).toHaveLength(1);
    expect(active[0]?.plan_id).toBe('enterprise');
    const audit = await first<{ n: number }>(
      db(),
      "SELECT COUNT(*) AS n FROM audit_log WHERE action = 'org.billing_overlay_accept' AND org_id = ?",
      [orgId],
    );
    expect(audit?.n).toBe(1);
  });

  it('different terms replace the subscription whole: one active, chained, old values gone', async () => {
    const { orgId } = await rk.org(['org_admin']);
    const first1 = (await (await accept(orgId)).json()) as OverlayDto;
    await projectOrg(jobCtxOf(rk.kit), orgId);
    expect(await credits(orgId)).toBe(5000);
    const next: OverlayTerms = { ...TERMS, priceMinor: 300_000, values: {} };
    const second = (await (await accept(orgId, { terms: next })).json()) as OverlayDto;
    expect(second.id).not.toBe(first1.id);
    expect(second.subscriptionId).not.toBe(first1.subscriptionId);
    const all = await subs(orgId);
    expect(all.filter((x) => x.status === 'active').map((x) => x.id)).toEqual([
      second.subscriptionId,
    ]);
    const prev = await first<{ previous_id: string; status: string }>(
      db(),
      'SELECT previous_id, status FROM billing_subscriptions WHERE id = ?',
      [second.subscriptionId],
    );
    expect(prev?.previous_id).toBe(first1.subscriptionId);
    const old = await first<{ status: string }>(
      db(),
      'SELECT status FROM billing_subscriptions WHERE id = ?',
      [first1.subscriptionId],
    );
    expect(old?.status).toBe('ended');
    expect(((await (await call('GET', orgId, key())).json()) as OverlayDto).id).toBe(second.id);
    await projectOrg(jobCtxOf(rk.kit), orgId);
    expect(await credits(orgId)).not.toBe(5000);
  });

  it('a change between the read and the write aborts the whole batch', async () => {
    const { orgId, userId } = await rk.org(['org_admin']);
    const before = await accept(orgId);
    const cur = (await before.json()) as OverlayDto;
    const stale = await subs(orgId).then((r) => r.find((x) => x.status !== 'active')?.id ?? 'gone');
    await expect(
      writeOverlay(jobCtxOf(rk.kit), {
        orgId,
        admin: { userId, sessionId: 's' },
        endId: stale,
        accountRevision: 0,
        subscriptionId: 'sub-new',
        overlayId: 'ov-new',
        catalogVersion: cur.catalogVersion,
        terms: {
          interval: 'month',
          priceMinor: 1,
          termMonths: 1,
          netDays: 1,
          meters: '{}',
          includedAddons: '[]',
          values: '{}',
          contract: '{}',
        },
        note: null,
        by: userId,
        now: rk.kit.clock.now(),
        termEndsAt: rk.kit.clock.now(),
        audit: { actorType: 'system', orgId, action: 'x', targetType: 'org', targetId: orgId },
      }),
    ).rejects.toMatchObject({ code: 'BILLING_CHANGED' });
    expect((await subs(orgId)).filter((x) => x.status === 'active')).toHaveLength(1);
    expect(await activeOverlay(db(), orgId)).toMatchObject({ id: cur.id });
  });

  it('sets the term end from termMonths at local midnight in the org zone', async () => {
    const { orgId } = await rk.org(['org_admin']);
    await run(
      db(),
      `INSERT OR REPLACE INTO settings (scope, key, value, updated_by, updated_at) VALUES (?, 'org.timeZone', '"Pacific/Auckland"', NULL, 1)`,
      [`org:${orgId}`],
    );
    clearSettingsCache(db());
    const res = (await (
      await accept(orgId, { terms: { ...TERMS, termMonths: 12 } })
    ).json()) as OverlayDto;
    const row = await first<{ term_ends_at: number; starts_at: number }>(
      db(),
      'SELECT term_ends_at, starts_at FROM billing_subscriptions WHERE id = ?',
      [res.subscriptionId],
    );
    const zone = 'Pacific/Auckland';
    const end = row?.term_ends_at ?? 0;
    expect(localDate(end, zone)).toBe(holdEnd(row?.starts_at ?? 0, zone, 12));
    // Local midnight: one millisecond earlier is still the day before.
    expect(localDate(end - 1, zone)).not.toBe(localDate(end, zone));
    expect(end).toBe(startOfDay(localDate(end, zone), zone));
  });

  it('refuses below the floor without a note and accepts it with one, audited', async () => {
    const { orgId } = await rk.org(['org_admin']);
    const low = { ...TERMS, priceMinor: 100_000 };
    const refused = await accept(orgId, { terms: low });
    expect(refused.status).toBe(422);
    expect(((await refused.json()) as { code: string }).code).toBe('OVERLAY_BELOW_FLOOR');
    expect(await activeOverlay(db(), orgId)).toBeNull();
    const ok = await accept(orgId, { terms: low, note: 'Launch partner' });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as OverlayDto).note).toBe('Launch partner');
    const audit = await first<{ n: number }>(
      db(),
      "SELECT COUNT(*) AS n FROM audit_log WHERE action = 'org.billing_overlay_accept' AND org_id = ?",
      [orgId],
    );
    expect(audit?.n).toBe(1);
  });

  it('refuses a key with the wrong scope, and a read without the money scope', async () => {
    const { orgId } = await rk.org(['org_admin']);
    const wrong = fake.platformKey({ scopes: ['platform:billing', 'platform:billing.money'] });
    expect((await call('POST', orgId, wrong, { terms: TERMS })).status).toBe(403);
    expect((await call('GET', orgId, wrong)).status).toBe(403);
    const noMoney = fake.platformKey({ scopes: ['platform:catalog'] });
    expect((await call('GET', orgId, noMoney)).status).toBe(403);
    expect(await activeOverlay(db(), orgId)).toBeNull();
  });

  it('needs the money scope to accept', async () => {
    const { orgId } = await rk.org(['org_admin']);
    const res = await call('POST', orgId, fake.platformKey({ scopes: ['platform:catalog'] }), {
      terms: TERMS,
    });
    expect(res.status).toBe(403);
  });
});
