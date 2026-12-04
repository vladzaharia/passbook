import { beforeAll, describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/index.ts';
import type {
  CloseBillingResultDto,
  PlanChangePreviewDto,
  PlanChangeResultDto,
  UndoResultDto,
} from '../../../shared/contracts/billing-plan-change.ts';
import { createApp } from '../../app.ts';
import { all, first, run } from '../../platform/db.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';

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
const DAY = 86_400_000;
const NOON = Date.UTC(2030, 5, 10, 19);
let seq = 0;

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

/** An org admin on `plan` since 1 June, on 10 June at noon. */
async function orgOn(plan: string, opts: { startsAt?: number; holdUntil?: number | null } = {}) {
  rk.kit.clock.set(NOON);
  const admin = await rk.org(['org_admin']);
  await run(db(), 'DELETE FROM billing_subscriptions WHERE org_id = ?', [admin.orgId]);
  await run(
    db(),
    `INSERT INTO billing_subscriptions (id, org_id, catalog_version, plan_id, interval, status, starts_at, hold_until, change_kind)
     VALUES (?, ?, 1, ?, 'month', 'active', ?, ?, 'admin')`,
    [
      `csub-${++seq}`,
      admin.orgId,
      plan,
      opts.startsAt ?? Date.UTC(2030, 5, 1, 7),
      opts.holdUntil ?? null,
    ],
  );
  return {
    orgId: admin.orgId,
    headers: fake.apiKey({ orgId: admin.orgId, scopes: ['billing:write'] }),
    userId: admin.userId,
  };
}

async function buy(orgId: string, addonId: string) {
  await run(
    db(),
    `INSERT INTO billing_purchases (id, org_id, catalog_version, addon_id, quantity, starts_at, ends_at, status, renews, idempotency_key)
     VALUES (?, ?, 1, ?, 1, ?, NULL, 'active', 0, ?)`,
    [`cpur-${++seq}`, orgId, addonId, Date.UTC(2030, 5, 1, 7), `cidem-${seq}`],
  );
}

const path = (orgId: string, tail: string) => `/api/v1/orgs/${orgId}/billing/${tail}`;
const preview = (o: { orgId: string; headers: Record<string, string> }, q: string) =>
  call('GET', path(o.orgId, `plan-change/preview?${q}`), o.headers);
const activePlan = async (orgId: string) =>
  (
    await first<{ plan_id: string }>(
      db(),
      "SELECT plan_id FROM billing_subscriptions WHERE org_id = ? AND status = 'active'",
      [orgId],
    )
  )?.plan_id;

describe('upgrade', () => {
  it('the preview equals what is applied, and the plan holds three months', async () => {
    const o = await orgOn('starter');
    const pre = (await (
      await preview(o, 'plan=standard&interval=month')
    ).json()) as PlanChangePreviewDto;
    expect(pre.kind).toBe('upgrade');
    const res = await call('POST', path(o.orgId, 'plan-change'), o.headers, {
      plan: 'standard',
      interval: 'month',
    });
    expect(res.status).toBe(200);
    const out = (await res.json()) as PlanChangeResultDto;
    expect(out.state).toBe('applied');
    expect(out.preview).toEqual(pre);
    expect(await activePlan(o.orgId)).toBe('standard');
    expect(pre.holdEnds).toBe('2030-09-10');
  });

  it('refuses a downgrade inside the hold', async () => {
    const o = await orgOn('standard');
    await call('POST', path(o.orgId, 'plan-change'), o.headers, {
      plan: 'business',
      interval: 'month',
    });
    const res = await call('POST', path(o.orgId, 'plan-change'), o.headers, {
      plan: 'starter',
      interval: 'month',
    });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code: string }).code).toBe('PLAN_HOLD');
    expect((await preview(o, 'plan=starter&interval=month')).status).toBe(409);
  });

  it('a last-7-days upgrade prorates and ends included add-ons with credit', async () => {
    const o = await orgOn('starter', { startsAt: Date.UTC(2030, 4, 25, 7) });
    rk.kit.clock.set(Date.UTC(2030, 5, 21, 19));
    await buy(o.orgId, 'self-check-in');
    const pre = (await (
      await preview(o, 'plan=standard&interval=month')
    ).json()) as PlanChangePreviewDto;
    expect(pre.prorationMinor).toBeGreaterThan(0);
    expect(pre.allowances.length).toBeGreaterThan(0);
    expect(pre.ends.map((e) => e.addonId)).toContain('self-check-in');
    expect(pre.ends[0]?.creditMinor).toBeGreaterThan(0);
  });
});

describe('downgrade', () => {
  it('schedules at the next period start and can be dropped', async () => {
    const o = await orgOn('standard');
    const res = await call('POST', path(o.orgId, 'plan-change'), o.headers, {
      plan: 'starter',
      interval: 'month',
    });
    expect(res.status).toBe(200);
    const out = (await res.json()) as PlanChangeResultDto;
    expect(out.state).toBe('scheduled');
    expect(out.effectiveOn).toBe('2030-07-01');
    expect(await activePlan(o.orgId)).toBe('standard');
    const del = await call('DELETE', path(o.orgId, 'scheduled-change'), o.headers);
    expect(((await del.json()) as { removed: boolean }).removed).toBe(true);
    const left = await all(
      db(),
      "SELECT id FROM billing_subscriptions WHERE org_id = ? AND status = 'scheduled'",
      [o.orgId],
    );
    expect(left).toHaveLength(0);
  });

  it('refuses ticked add-ons whose parent is not kept, and applies what the preview showed', async () => {
    const o = await orgOn('business');
    const pre = (await (
      await preview(o, 'plan=starter&interval=month')
    ).json()) as PlanChangePreviewDto;
    const walk = pre.keep.find((k) => k.addonId === 'kiosk-walk-ins');
    expect(walk?.requires).toContain('self-check-in');
    const bad = await call('POST', path(o.orgId, 'plan-change'), o.headers, {
      plan: 'starter',
      interval: 'month',
      keepAddonIds: ['kiosk-walk-ins'],
    });
    expect(bad.status).toBe(422);
    expect(JSON.stringify(await bad.json())).toContain('ADDON_REQUIRED');
    const ok = await call('POST', path(o.orgId, 'plan-change'), o.headers, {
      plan: 'starter',
      interval: 'month',
      keepAddonIds: ['self-check-in', 'kiosk-walk-ins'],
    });
    expect(ok.status).toBe(200);
    const out = (await ok.json()) as PlanChangeResultDto;
    const kept = out.preview.keep
      .filter((k) => k.ticked)
      .map((k) => k.addonId)
      .sort();
    expect(kept).toEqual(['kiosk-walk-ins', 'self-check-in']);
    const rows = await all<{ addon_id: string }>(
      db(),
      "SELECT addon_id FROM billing_purchases WHERE org_id = ? AND status = 'scheduled' ORDER BY addon_id",
      [o.orgId],
    );
    expect(rows.map((r) => r.addon_id)).toEqual(kept);
  });
});

describe('over the new limit', () => {
  it('refuses a downgrade and lists the objects to remove', async () => {
    const o = await orgOn('business');
    for (let i = 0; i < 200; i++)
      await run(
        db(),
        'INSERT INTO scan_zones (id, org_id, key, name, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 1)',
        [`zone-${o.orgId}-${i}`, o.orgId, `z${i}`, `Zone ${i}`],
      );
    const res = await call('POST', path(o.orgId, 'plan-change'), o.headers, {
      plan: 'starter',
      interval: 'month',
    });
    expect(res.status).toBe(409);
    const body = JSON.stringify(await res.json());
    expect(body).toContain('OVER_NEW_LIMIT');
    expect(body).toContain('scanning.zones/zone-');
  });
});

describe('undo', () => {
  it('within seven days restores the ended add-ons; after the period closes it is refused', async () => {
    const o = await orgOn('starter');
    await buy(o.orgId, 'self-check-in');
    await call('POST', path(o.orgId, 'plan-change'), o.headers, {
      plan: 'standard',
      interval: 'month',
    });
    const ended = await first<{ status: string }>(
      db(),
      "SELECT status FROM billing_purchases WHERE org_id = ? AND addon_id = 'self-check-in'",
      [o.orgId],
    );
    expect(ended?.status).not.toBe('active');
    const res = await call('POST', path(o.orgId, 'plan-change/undo'), o.headers);
    expect(res.status).toBe(200);
    const out = (await res.json()) as UndoResultDto;
    expect(out.restoredAddonIds).toContain('self-check-in');
    expect(await activePlan(o.orgId)).toBe('starter');
    const back = await first<{ status: string; ends_at: number | null }>(
      db(),
      "SELECT status, ends_at FROM billing_purchases WHERE org_id = ? AND addon_id = 'self-check-in'",
      [o.orgId],
    );
    expect(back).toEqual({ status: 'active', ends_at: null });
  });

  it('is refused with the Stub rule when the admin took a new Stub after upgrading', async () => {
    const o = await orgOn('trial');
    const up = await call('POST', path(o.orgId, 'plan-change'), o.headers, {
      plan: 'standard',
      interval: 'month',
    });
    expect(up.status).toBe(200);
    const other = await orgOn('trial');
    const inv = `cinv-${++seq}`;
    await run(
      db(),
      `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
       VALUES (?, ?, ?, '["org_admin"]', ?, ?, ?, ?)`,
      [inv, other.orgId, `${inv}@x.test`, inv, NOON, NOON + 1000, NOON],
    );
    await run(
      db(),
      `INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at)
       VALUES (?, ?, ?, ?, '["org_admin"]', ?)`,
      [`cmem-${seq}`, other.orgId, o.userId, inv, NOON],
    );
    const res = await call('POST', path(o.orgId, 'plan-change/undo'), o.headers);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code: string }).code).toBe('STUB_ONE_PER_ADMIN');
    expect(await activePlan(o.orgId)).toBe('standard');
  });

  it('is refused once the period has closed', async () => {
    const o = await orgOn('starter');
    await call('POST', path(o.orgId, 'plan-change'), o.headers, {
      plan: 'standard',
      interval: 'month',
    });
    rk.kit.clock.set(NOON + 25 * DAY);
    const res = await call('POST', path(o.orgId, 'plan-change/undo'), o.headers);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code: string }).code).toBe('UNDO_NOT_ALLOWED');
  });
});

describe('close', () => {
  it('ends the subscription and returns the final statement', async () => {
    const o = await orgOn('standard');
    const res = await call('POST', path(o.orgId, 'close'), o.headers);
    expect(res.status).toBe(200);
    const out = (await res.json()) as CloseBillingResultDto;
    expect(out.finalStatement.period).toBe('2030-06');
    expect(await activePlan(o.orgId)).toBeUndefined();
    const audit = await first(
      db(),
      "SELECT id FROM audit_log WHERE org_id = ? AND action = 'org.billing_close'",
      [o.orgId],
    );
    expect(audit).not.toBeNull();
  });
});
