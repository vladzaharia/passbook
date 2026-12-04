import { beforeAll, describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/index.ts';
import type {
  AddonListDto,
  PurchasePreviewDto,
  PurchaseResultDto,
} from '../../../shared/contracts/billing-purchases.ts';
import { createApp } from '../../app.ts';
import { all, run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { previewAddonPurchase } from './service-addons.ts';

const fake = fakeAuth();
let rk: RetentionKit;
let app: ReturnType<typeof createApp>;
// 10:00 in Los Angeles on 1 January 2030: day 0 of a 31-day period.
const START = Date.UTC(2030, 0, 1, 18);

beforeAll(async () => {
  rk = await retentionKit();
  fake.bindSessions(rk.kit.env.DB, rk.kit.clock);
  fake.bindApiKeys(rk.kit.env, rk.kit.clock);
  app = createApp({ stores: fake.stores, clock: rk.kit.clock });
  // Door add-ons stay unsold until their features ship; these tests sell them.
  await run(rk.kit.env.DB, 'DROP TRIGGER catalog_addons_immutable_update');
  await run(
    rk.kit.env.DB,
    "UPDATE catalog_addons SET sellable = 1 WHERE id IN ('self-check-in', 'kiosk-walk-ins')",
  );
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
  await run(
    rk.kit.env.DB,
    'UPDATE billing_subscriptions SET plan_id = ?, starts_at = ? WHERE org_id = ?',
    [plan, START - 86_400_000, o.orgId],
  );
  return {
    orgId: o.orgId,
    headers: fake.session({ userId: o.userId, roles: ['user'], authTime: START }),
    base: `/api/v1/orgs/${o.orgId}/billing`,
  };
}

let n = 0;
const hold = async (orgId: string, addon: string, key = `held-${++n}`) =>
  run(
    rk.kit.env.DB,
    `INSERT INTO billing_purchases (id, org_id, catalog_version, addon_id, quantity, starts_at, status, renews, idempotency_key)
     VALUES (?, ?, 1, ?, 1, ?, 'active', 1, ?)`,
    [`p-${key}`, orgId, addon, START - 5 * 86_400_000, `${key}-${orgId}`],
  );
const buy = (o: Awaited<ReturnType<typeof org>>, body: object, key: string) =>
  call('POST', `${o.base}/purchases`, { ...o.headers, 'idempotency-key': key }, body);

describe('add-ons', () => {
  it('lists what the plan sells and not what it includes', async () => {
    const o = await org('starter');
    const body = (await (await call('GET', `${o.base}/addons`, o.headers)).json()) as AddonListDto;
    expect(body.planId).toBe('starter');
    expect(body.addons.map((a) => a.id)).toContain('scanners-5');
    const std = await org('standard');
    const s = (await (await call('GET', `${std.base}/addons`, std.headers)).json()) as AddonListDto;
    expect(s.includedIds).toContain('self-check-in');
    expect(s.addons.map((a) => a.id)).not.toContain('self-check-in');
  });

  it('refuses an add-on the plan includes', async () => {
    const o = await org('standard');
    const res = await call('POST', `${o.base}/purchases/preview`, o.headers, {
      addonId: 'self-check-in',
    });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code: string }).code).toBe('ADDON_INCLUDED');
  });

  it('brings Self check-in kiosk with Kiosk walk-ins on Admit One: $68', async () => {
    const o = await org('starter');
    const res = await call('POST', `${o.base}/purchases/preview`, o.headers, {
      addonId: 'kiosk-walk-ins',
    });
    const p = (await res.json()) as PurchasePreviewDto;
    expect(p.buys.map((b) => [b.addonId, b.required])).toEqual([
      ['kiosk-walk-ins', false],
      ['self-check-in', true],
    ]);
    expect(p.deltaMinor).toBe(6800);
  });

  it('projects a pack as a delta, buys it once per key, and removes it at the period end', async () => {
    const o = await org('starter');
    const pre = (await (
      await call('POST', `${o.base}/purchases/preview`, o.headers, { addonId: 'scanners-5' })
    ).json()) as PurchasePreviewDto;
    expect(pre.deltaMinor).toBe(2500);
    const req = { addonId: 'scanners-5', acceptedTotalMinor: pre.totalMinor };
    const first = await buy(o, req, 'k1');
    expect(first.status).toBe(201);
    const made = (await first.json()) as PurchaseResultDto;
    expect(made.purchases).toHaveLength(1);
    const again = (await (await buy(o, req, 'k1')).json()) as PurchaseResultDto;
    expect(again.purchases[0]?.id).toBe(made.purchases[0]?.id);
    const stale = await buy(o, { addonId: 'scanners-5', acceptedTotalMinor: 1 }, 'k2');
    expect(((await stale.json()) as { code: string }).code).toBe('PREVIEW_CHANGED');

    const pid = made.purchases[0]?.id;
    const del = await call('DELETE', `${o.base}/purchases/${pid}`, o.headers);
    expect(del.status).toBe(200);
    const gone = (await del.json()) as PurchaseResultDto;
    expect(gone.purchases[0]).toMatchObject({ status: 'active', endsOn: '2030-02-01' });
    const list = (await (
      await call('GET', `${o.base}/purchases`, o.headers)
    ).json()) as PurchaseResultDto;
    expect(list.purchases[0]?.endsAt).toBe(gone.purchases[0]?.endsAt);
  });

  it('refuses to remove a required add-on while its dependant stays: ADDON_REQUIRED', async () => {
    const o = await org('starter');
    const made = (await (
      await buy(o, { addonId: 'kiosk-walk-ins' }, 'k3')
    ).json()) as PurchaseResultDto;
    const parent = made.purchases.find((p) => p.addonId === 'self-check-in');
    const child = made.purchases.find((p) => p.addonId === 'kiosk-walk-ins');
    expect(parent?.requiredBy).toBe(child?.id);
    const res = await call('DELETE', `${o.base}/purchases/${parent?.id}`, o.headers);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code: string }).code).toBe('ADDON_REQUIRED');
    const both = await call('DELETE', `${o.base}/purchases/${parent?.id}?both=true`, o.headers);
    const ended = (await both.json()) as PurchaseResultDto;
    expect(ended.purchases.map((p) => p.addonId).sort()).toEqual([
      'kiosk-walk-ins',
      'self-check-in',
    ]);
    expect(ended.purchases.every((p) => p.endsAt !== null)).toBe(true);
  });

  it('refuses a removal under hold', async () => {
    const o = await org('starter');
    await hold(o.orgId, 'scanners-5', 'h1');
    await run(rk.kit.env.DB, 'UPDATE billing_subscriptions SET hold_until = ? WHERE org_id = ?', [
      START + 86_400_000,
      o.orgId,
    ]);
    const res = await call('DELETE', `${o.base}/purchases/p-h1`, o.headers);
    expect(((await res.json()) as { code: string }).code).toBe('PLAN_HOLD');
  });

  it('refuses a pack removal while counts exceed the new limits: OVER_NEW_LIMIT lists the objects', async () => {
    const o = await org('starter');
    await hold(o.orgId, 'scanners-5', 'o1');
    const ids = Array.from({ length: 200 }, (_, i) => `sc-${o.orgId}-${i}`);
    await run(
      rk.kit.env.DB,
      `INSERT INTO scanners
       (id,org_id,mode,kind,device_role,name,settings,time_zone,created_at,updated_at)
       SELECT value,?,'live','device','scan',value,'{}','UTC',1,1 FROM json_each(?)`,
      [o.orgId, JSON.stringify(ids)],
    );
    const res = await call(
      'DELETE',
      `${o.base}/purchases/p-o1-${o.orgId}`.replace(`-${o.orgId}`, ''),
      o.headers,
    );
    expect(res.status).toBe(409);
    const body = (await res.json()) as { code: string };
    expect(body.code).toBe('OVER_NEW_LIMIT');
    expect(JSON.stringify(body)).toContain('scanning.devices/');
  });

  it('refuses the second of two pack removals when the first already ended: counts exceed the plan alone', async () => {
    const o = await org('starter');
    await hold(o.orgId, 'scanners-5', 'm1a');
    await hold(o.orgId, 'scanners-5', 'm1b');
    const ids = Array.from({ length: 8 }, (_, i) => `sc-${o.orgId}-${i}`);
    await run(
      rk.kit.env.DB,
      `INSERT INTO scanners
       (id,org_id,mode,kind,device_role,name,settings,time_zone,created_at,updated_at)
       SELECT value,?,'live','device','scan',value,'{}','UTC',1,1 FROM json_each(?)`,
      [o.orgId, JSON.stringify(ids)],
    );
    const first = await call('DELETE', `${o.base}/purchases/p-m1a`, o.headers);
    expect(first.status).toBe(200);
    const second = await call('DELETE', `${o.base}/purchases/p-m1b`, o.headers);
    expect(second.status).toBe(409);
    const body = (await second.json()) as { code: string };
    expect(body.code).toBe('OVER_NEW_LIMIT');
    expect(JSON.stringify(body)).toContain('scanning.devices/');
  });

  it('case I: AutoUp off says Season Pass would cost $2 less; on moves instead, $110', async () => {
    const o = await org('starter');
    for (const id of ['desk-approvals', 'customer-screen', 'self-check-in'])
      await hold(o.orgId, id);
    const rows = await all(rk.kit.env.DB, 'SELECT id FROM billing_purchases WHERE org_id = ?', [
      o.orgId,
    ]);
    expect(rows).toHaveLength(3);
    const offRes = await call('POST', `${o.base}/purchases/preview`, o.headers, {
      addonId: 'scanners-5',
    });
    const off = (await offRes.json()) as PurchasePreviewDto;
    expect(off.nudge).toMatchObject({ plan: 'standard', savesMinor: 200 });
    expect(off.autoUpInstead).toBeNull();
    const ctx = createServiceContext(rk.kit.env, { clock: rk.kit.clock });
    const on = await previewAddonPurchase(
      ctx,
      o.orgId,
      { addonId: 'scanners-5', quantity: 1 },
      true,
    );
    expect(on.autoUpInstead).toEqual({ plan: 'standard', gapMinor: 11000 });
    expect(on.nudge).toBeNull();
  });
});
