import { beforeAll, describe, expect, it } from 'vitest';
import { fakeAuth, makeTemplate, persistTemplate } from '../../../../test/helpers/index.ts';
import type { RateLine } from '../../../shared/billing/rate/types.ts';
import type { PurchasePreviewDto } from '../../../shared/contracts/billing-purchases.ts';
import { createApp } from '../../app.ts';
import { all, first, run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { loadPurchaseContext, previewBuys, resolveBuy } from './service-addons.ts';
import { prepareOneOff, purchaseOneOff } from './service-one-off.ts';

const fake = fakeAuth();
let rk: RetentionKit;
let app: ReturnType<typeof createApp>;
// 10:00 in Los Angeles on 1 January 2030: day 0 of a 31-day period.
const START = Date.UTC(2030, 0, 1, 18);
const db = () => rk.kit.env.DB;

beforeAll(async () => {
  rk = await retentionKit();
  fake.bindSessions(rk.kit.env.DB, rk.kit.clock);
  fake.bindApiKeys(rk.kit.env, rk.kit.clock);
  app = createApp({ stores: fake.stores, clock: rk.kit.clock });
}, 30_000);

const call = (method: string, path: string, headers: Record<string, string>, body?: unknown) =>
  app.request(
    path,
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

async function org(plan: string) {
  rk.kit.clock.set(START);
  const o = await rk.org(['org_admin']);
  await run(db(), 'UPDATE billing_subscriptions SET plan_id = ?, starts_at = ? WHERE org_id = ?', [
    plan,
    START - 86_400_000,
    o.orgId,
  ]);
  const template = makeTemplate({ orgId: o.orgId, id: `tpl-${o.orgId}` });
  await persistTemplate(rk.kit.fx, template.resolved);
  return {
    orgId: o.orgId,
    templateId: template.resolved.id,
    headers: fake.session({ userId: o.userId, roles: ['user'], authTime: START }),
    base: `/api/v1/orgs/${o.orgId}/billing`,
  };
}
const oneOffs = (orgId: string) =>
  all<{ id: string; period_key: string; total_minor: number; status: string }>(
    db(),
    "SELECT id, period_key, total_minor, status FROM billing_statements WHERE org_id = ? AND kind = 'one_off'",
    [orgId],
  );

describe('one-off statement of a purchase', () => {
  it('totals the accepted preview, and the purchase points at its line', async () => {
    const o = await org('starter');
    const pre = (await (
      await call('POST', `${o.base}/purchases/preview`, o.headers, { addonId: 'scanners-5' })
    ).json()) as PurchasePreviewDto;
    const res = await call(
      'POST',
      `${o.base}/purchases`,
      { ...o.headers, 'idempotency-key': 'oo-1' },
      { addonId: 'scanners-5', quantity: 1, acceptedTotalMinor: pre.totalMinor },
    );
    expect(res.status).toBe(201);
    const [statement, ...rest] = await oneOffs(o.orgId);
    expect(rest).toHaveLength(0);
    expect(statement?.total_minor).toBe(pre.deltaMinor);
    expect(statement?.period_key.startsWith('purchase:')).toBe(true);
    const purchase = await first<{ statement_line_id: string | null }>(
      db(),
      "SELECT statement_line_id FROM billing_purchases WHERE org_id = ? AND addon_id = 'scanners-5'",
      [o.orgId],
    );
    expect(purchase?.statement_line_id).toBeTruthy();
    const line = await first<{ statement_id: string; amount_minor: number }>(
      db(),
      'SELECT statement_id, amount_minor FROM billing_statement_lines WHERE id = ?',
      [purchase?.statement_line_id ?? ''],
    );
    expect(line).toEqual({ statement_id: statement?.id, amount_minor: pre.deltaMinor });
  });

  it('is written once for a retried key', async () => {
    const o = await org('starter');
    const send = () =>
      call(
        'POST',
        `${o.base}/purchases`,
        { ...o.headers, 'idempotency-key': 'oo-2' },
        { addonId: 'scanners-5', quantity: 1 },
      );
    expect((await send()).status).toBe(201);
    expect((await send()).status).toBeLessThan(300);
    expect(await oneOffs(o.orgId)).toHaveLength(1);
  });

  it('throws when the lines are not the accepted total, and writes nothing', async () => {
    const o = await org('starter');
    const ctx = createServiceContext(rk.kit.env, { clock: rk.kit.clock });
    const p = await loadPurchaseContext(ctx, o.orgId);
    const buys = resolveBuy(p, { addonId: 'scanners-5', quantity: 1 });
    const lines = previewBuys(p, buys).lines.filter((l) => l.addonId === 'scanners-5');
    const input = {
      orgId: o.orgId,
      source: { kind: 'purchase' as const, id: 'x' },
      lines: lines as readonly RateLine[],
      input: p.input,
      span: [p.now, p.periodEnd] as const,
      zone: p.zone,
      catalogVersion: p.sub.catalog_version,
    };
    const total = lines.reduce((n, l) => n + l.amountMinor, 0);
    await expect(
      prepareOneOff(ctx, { ...input, acceptedTotalMinor: total + 1 }),
    ).rejects.toMatchObject({
      code: 'ONE_OFF_MISMATCH',
    });
    await expect(
      prepareOneOff(ctx, { ...input, acceptedTotalMinor: total }),
    ).resolves.toBeDefined();
    expect(await oneOffs(o.orgId)).toHaveLength(0);
  });
});

describe('the accepted preview against the rated total (S1 L1)', () => {
  it('refuses an accepted delta that is not the add-on advance the rater bills', async () => {
    const o = await org('starter');
    const ctx = createServiceContext(rk.kit.env, { clock: rk.kit.clock });
    const p = await loadPurchaseContext(ctx, o.orgId);
    const buys = resolveBuy(p, { addonId: 'scanners-5', quantity: 1 });
    const lines = previewBuys(p, buys).lines as readonly RateLine[];
    const advance = lines
      .filter((l) => l.timing === 'advance' && l.addonId === 'scanners-5')
      .reduce((n, l) => n + l.amountMinor, 0);
    expect(advance).toBeGreaterThan(0);
    await expect(purchaseOneOff(ctx, p, buys, 'pu-1', lines, advance + 1)).rejects.toMatchObject({
      code: 'ONE_OFF_MISMATCH',
    });
    await expect(purchaseOneOff(ctx, p, buys, 'pu-1', lines, advance)).resolves.toBeDefined();
  });
});

describe('one-off statement of an event pass', () => {
  it('is the pass fee, written with the pass', async () => {
    const o = await org('starter');
    const res = await call(
      'POST',
      `${o.base}/event-passes`,
      { ...o.headers, 'idempotency-key': 'ep-1' },
      {
        size: 'S',
        templateIds: [o.templateId],
        onSaleFrom: '2030-01-05',
        doorDays: ['2030-01-10', '2030-01-11'],
        acceptedTotalMinor: 19900,
      },
    );
    expect(res.status).toBe(201);
    const made = (await res.json()) as { id: string };
    const [statement, ...rest] = await oneOffs(o.orgId);
    expect(rest).toHaveLength(0);
    expect(statement).toMatchObject({
      total_minor: 19900,
      period_key: `event_pass:${made.id}`,
    });
    const lines = await all<{ kind: string; amount_minor: number }>(
      db(),
      'SELECT kind, amount_minor FROM billing_statement_lines WHERE statement_id = ?',
      [statement?.id ?? ''],
    );
    expect(lines).toEqual([{ kind: 'event_pass', amount_minor: 19900 }]);
  });
});
