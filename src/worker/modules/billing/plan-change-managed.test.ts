import { beforeAll, describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/index.ts';
import type {
  PlanChangePreviewDto,
  PlanChangeResultDto,
} from '../../../shared/contracts/billing-plan-change.ts';
import { createApp } from '../../app.ts';
import { first, run } from '../../platform/db.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { downgradeNotice } from './plan-change-notice.ts';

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

async function orgOn(plan: string) {
  rk.kit.clock.set(NOON);
  const admin = await rk.org(['org_admin']);
  await run(db(), 'DELETE FROM billing_subscriptions WHERE org_id = ?', [admin.orgId]);
  await run(
    db(),
    `INSERT INTO billing_subscriptions (id, org_id, catalog_version, plan_id, interval, status, starts_at, change_kind)
     VALUES (?, ?, 1, ?, 'month', 'active', ?, 'admin')`,
    [`msub-${++seq}`, admin.orgId, plan, Date.UTC(2030, 5, 1, 7)],
  );
  return {
    orgId: admin.orgId,
    headers: fake.apiKey({ orgId: admin.orgId, scopes: ['billing:write'] }),
  };
}

async function brand(orgId: string, name: string) {
  const id = `mbrand-${++seq}`;
  await run(
    db(),
    `INSERT INTO brands (id, org_id, name, branding, status, revision, created_at, updated_at)
     VALUES (?, ?, ?, '{}', 'active', 1, ?, ?)`,
    [id, orgId, name, seq, seq],
  );
  return id;
}

async function appleId(orgId: string, brandId: string | null, ref: string) {
  const id = `mident-${++seq}`;
  await run(
    db(),
    `INSERT INTO signing_identities (id, org_id, label, pass_type_identifier, team_identifier, source, env_prefix, is_default, created_at, provenance, brand_id)
     VALUES (?, ?, ?, ?, 'TEAM123456', 'env', 'X', 0, 1, 'managed', ?)`,
    [id, orgId, ref, `${ref}.${seq}`, brandId],
  );
  return id;
}

const path = (orgId: string, tail: string) => `/api/v1/orgs/${orgId}/billing/${tail}`;
const change = (o: { orgId: string; headers: Record<string, string> }, body: unknown) =>
  call('POST', path(o.orgId, 'plan-change'), o.headers, {
    plan: 'business',
    interval: 'month',
    ...(body as object),
  });

describe('downgrade with managed IDs', () => {
  it('moves an org with no brands and no managed ID', async () => {
    const o = await orgOn('premium');
    const res = await change(o, {});
    expect(res.status).toBe(200);
    expect(((await res.json()) as PlanChangeResultDto).state).toBe('scheduled');
  });

  it('refuses while Apple IDs are held and states the need', async () => {
    const o = await orgOn('premium');
    const kids = await brand(o.orgId, 'Kids Club');
    await appleId(o.orgId, null, 'pass.test.main');
    await appleId(o.orgId, kids, 'pass.test.kids');
    const res = await change(o, {});
    expect(res.status).toBe(409);
    const body = (await res.json()) as {
      code: string;
      need: number;
      limit: number;
      issues: { message: string }[];
    };
    expect(body.code).toBe('OVER_NEW_LIMIT');
    expect(body.need).toBe(2);
    expect(body.limit).toBe(0);
    expect(body.issues.map((i) => i.message).join()).toMatch(/Kids Club: pass\.test\.kids\.\d+/);
  });

  it('needs one more than the brands when no ID is held', async () => {
    const o = await orgOn('premium');
    await brand(o.orgId, 'Kids Club');
    await brand(o.orgId, 'Teens');
    const res = await change(o, {});
    expect(res.status).toBe(409);
    expect(((await res.json()) as { need: number }).need).toBe(3);
  });

  it('is allowed with keepAddons for the shortfall, and the preview offers it', async () => {
    const o = await orgOn('premium');
    const kids = await brand(o.orgId, 'Kids Club');
    await appleId(o.orgId, null, 'pass.test.main');
    await appleId(o.orgId, kids, 'pass.test.kids');
    const pre = (await (
      await call(
        'GET',
        path(
          o.orgId,
          'plan-change/preview?plan=business&interval=month&keep=managed-pass-type-id:2',
        ),
        o.headers,
      )
    ).json()) as PlanChangePreviewDto;
    const offer = pre.keep.find((k) => k.addonId === 'managed-pass-type-id');
    expect(offer?.quantity).toBe(2);
    expect(offer?.ticked).toBe(true);
    const short = await change(o, {
      keepAddons: [{ addonId: 'managed-pass-type-id', quantity: 1 }],
    });
    expect(short.status).toBe(409);
    const ok = await change(o, { keepAddons: [{ addonId: 'managed-pass-type-id', quantity: 2 }] });
    expect(ok.status).toBe(200);
    const row = await first<{ quantity: number }>(
      db(),
      "SELECT quantity FROM billing_purchases WHERE org_id = ? AND addon_id = 'managed-pass-type-id' AND status = 'scheduled'",
      [o.orgId],
    );
    expect(row?.quantity).toBe(2);
    // The IDs stay held, so the passes on them keep updating.
    const held = await first<{ n: number }>(
      db(),
      'SELECT COUNT(*) AS n FROM signing_identities WHERE org_id = ? AND retired_at IS NULL',
      [o.orgId],
    );
    expect(held?.n).toBe(2);
  });

  it('is allowed once the IDs and brands are retired', async () => {
    const o = await orgOn('premium');
    const kids = await brand(o.orgId, 'Kids Club');
    await appleId(o.orgId, kids, 'pass.test.kids');
    expect((await change(o, {})).status).toBe(409);
    await run(db(), 'UPDATE signing_identities SET issuing = 0, retired_at = 2 WHERE org_id = ?', [
      o.orgId,
    ]);
    await run(db(), "UPDATE brands SET status = 'archived' WHERE org_id = ?", [o.orgId]);
    expect((await change(o, {})).status).toBe(200);
  });

  it('the notice names the IDs and brands that go, with the date in the org zone', async () => {
    const o = await orgOn('premium');
    const kids = await brand(o.orgId, 'Kids Club');
    await appleId(o.orgId, kids, 'pass.test.kids');
    await run(
      db(),
      `INSERT INTO billing_subscriptions (id, org_id, catalog_version, plan_id, interval, status, starts_at, change_kind)
       VALUES (?, ?, 1, 'business', 'month', 'scheduled', ?, 'admin')`,
      [`msub-${++seq}`, o.orgId, Date.UTC(2030, 6, 1, 7)],
    );
    const mail = await downgradeNotice(rk.kit.ctx, o.orgId);
    expect(mail?.text).toMatch(/Kids Club: pass\.test\.kids\.\d+/);
    expect(mail?.text).toContain('Kids Club');
    expect(mail?.subject).toContain('Jul 1');
  });

  it('the notice counts each provider against the limit, not the two pooled', async () => {
    const o = await orgOn('business');
    // The plan includes 3: two Apple and two Google IDs are 4 pooled but only 2 of each.
    const kids = await brand(o.orgId, 'Kids Club');
    for (const owner of [null, kids]) {
      await appleId(o.orgId, owner, 'pass.test.apple');
      await run(
        db(),
        `INSERT INTO wallet_credentials (id, scope, org_id, mode, provider, identity_hash, identity_hint, provenance, brand_id, created_at, updated_at)
         VALUES (?, 'org', ?, 'live', 'google', ?, 'abcd', 'managed', ?, 1, 1)`,
        [`mg-${++seq}`, o.orgId, String(seq).repeat(64).slice(0, 64), owner],
      );
    }
    await run(
      db(),
      `INSERT INTO billing_subscriptions (id, org_id, catalog_version, plan_id, interval, status, starts_at, change_kind)
       VALUES (?, ?, 1, 'premium', 'month', 'scheduled', ?, 'admin')`,
      [`msub-${++seq}`, o.orgId, Date.UTC(2030, 6, 1, 7)],
    );
    expect(await downgradeNotice(rk.kit.ctx, o.orgId)).toBeNull();
  });

  it('says how many more when an org holds more IDs than are listed', async () => {
    const o = await orgOn('premium');
    // One managed ID per brand, so 27 brands each hold one.
    for (let n = 0; n < 27; n++)
      await appleId(o.orgId, await brand(o.orgId, `B${n}`), 'pass.test.many');
    const res = await change(o, {});
    expect(res.status).toBe(409);
    const body = (await res.json()) as { detail: string; need: number; issues: unknown[] };
    expect(body.issues).toHaveLength(50);
    expect(body.detail).toContain('and 4 more');
    await run(
      db(),
      `INSERT INTO billing_subscriptions (id, org_id, catalog_version, plan_id, interval, status, starts_at, change_kind)
       VALUES (?, ?, 1, 'business', 'month', 'scheduled', ?, 'admin')`,
      [`msub-${++seq}`, o.orgId, Date.UTC(2030, 6, 1, 7)],
    );
    const mail = await downgradeNotice(rk.kit.ctx, o.orgId);
    expect(mail?.text).toContain('- and 2 more');
  });
});
