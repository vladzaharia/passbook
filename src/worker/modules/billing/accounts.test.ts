import { beforeAll, describe, expect, it } from 'vitest';
import { fakeAuth, makeUser } from '../../../../test/helpers/index.ts';
import { prorate } from '../../../shared/billing/rate/money.ts';
import { planOf } from '../../../shared/catalog/offers.ts';
import { CATALOG_V1 } from '../../../shared/catalog/v1.ts';
import type { OrgBillingDto } from '../../../shared/contracts/billing-accounts.ts';
import { createApp } from '../../app.ts';
import { all, first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { periodOf } from '../usage/periods.ts';
import { dueAfter, linesOf, seedUsage, statementsOf } from './close-test-fixtures.ts';
import { closeOne } from './service-close.ts';

const fake = fakeAuth();
let rk: RetentionKit;
let app: ReturnType<typeof createApp>;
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
const orgPath = (orgId: string) => `/api/v1/orgs/${orgId}/billing`;
const planPath = (orgId: string) => `/api/v1/platform/orgs/${orgId}/billing/plan`;
const PLAN = { plan: 'business', interval: 'year', note: 'Agreed on a call' } as const;

async function member(orgId: string, roles: string[]) {
  const { fx, env, clock } = rk.kit;
  const user = await makeUser(fx);
  const invitationId = fx.ids.id();
  const now = clock.now();
  await run(
    env.DB,
    `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      invitationId,
      orgId,
      user.primaryEmail,
      JSON.stringify(roles),
      fx.ids.token(),
      now,
      now + 3_600_000,
      now,
    ],
  );
  await run(
    env.DB,
    `INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
    [fx.ids.id(), orgId, user.id, invitationId, JSON.stringify(roles), now],
  );
  return { orgId, headers: fake.user(user.id) };
}

async function people() {
  const admin = await rk.org(['org_admin']);
  const reader = await member(admin.orgId, ['read_only']);
  const operator = await member(admin.orgId, ['pass_operator']);
  const root = await rk.platform();
  return {
    orgId: admin.orgId,
    admin: fake.user(admin.userId),
    reader,
    operator,
    root: fake.session({ userId: root.userId, roles: ['admin', 'user'] }),
  };
}

describe('GET /orgs/{id}/billing', () => {
  it('reads the account and the first subscription of an org', async () => {
    const p = await people();
    const res = await call('GET', orgPath(p.orgId), p.admin);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = (await res.json()) as OrgBillingDto;
    expect(body).toMatchObject({
      orgId: p.orgId,
      payerOrgId: p.orgId,
      billable: false,
      subscription: { planId: 'legacy', interval: 'month', status: 'active', changeKind: 'new' },
      purchases: [],
    });
  });

  it('hides a payer that is another org', async () => {
    const p = await people();
    await run(rk.kit.env.DB, 'UPDATE billing_accounts SET payer_org_id = ? WHERE org_id = ?', [
      (await rk.org(['org_admin'])).orgId,
      p.orgId,
    ]);
    const body = (await (await call('GET', orgPath(p.orgId), p.admin)).json()) as OrgBillingDto;
    expect(body.payerOrgId).toBeNull();
  });

  it('reads dates in the org zone, never UTC', async () => {
    const p = await people();
    // 02:00 UTC on 2 January is the evening of 1 January in the default Los Angeles zone.
    const at = Date.UTC(2030, 0, 2, 2, 0, 0);
    await run(rk.kit.env.DB, 'UPDATE billing_subscriptions SET starts_at = ? WHERE org_id = ?', [
      at,
      p.orgId,
    ]);
    clearSettingsCache(rk.kit.env.DB);
    const la = (await (await call('GET', orgPath(p.orgId), p.admin)).json()) as OrgBillingDto;
    expect(la.timeZone).toBe('America/Los_Angeles');
    expect(la.subscription?.startsAt).toBe(at);
    expect(la.subscription?.startsOn).toBe('2030-01-01');

    await run(
      rk.kit.env.DB,
      `INSERT OR REPLACE INTO settings (scope, key, value, updated_by, updated_at) VALUES (?, 'org.timeZone', '"Pacific/Auckland"', NULL, 1)`,
      [`org:${p.orgId}`],
    );
    clearSettingsCache(rk.kit.env.DB);
    const nz = (await (await call('GET', orgPath(p.orgId), p.admin)).json()) as OrgBillingDto;
    expect(nz.subscription?.startsOn).toBe('2030-01-02');
  });

  it('reads for read_only, and refuses a role and a key without billing:read', async () => {
    const p = await people();
    expect((await call('GET', orgPath(p.reader.orgId), p.reader.headers)).status).toBe(200);
    expect((await call('GET', orgPath(p.operator.orgId), p.operator.headers)).status).toBe(403);
    const key = (scopes: ('billing:read' | 'org:read' | 'passes:read')[]) =>
      fake.apiKey({ orgId: p.orgId, scopes });
    expect((await call('GET', orgPath(p.orgId), key(['org:read', 'passes:read']))).status).toBe(
      403,
    );
    expect((await call('GET', orgPath(p.orgId), key(['billing:read']))).status).toBe(200);
    expect((await call('GET', orgPath(p.orgId), {})).status).toBe(401);
  });

  it('refuses another org', async () => {
    const p = await people();
    const other = await rk.org(['org_admin']);
    expect((await call('GET', orgPath(other.orgId), p.admin)).status).toBe(403);
  });
});

describe('POST /platform/orgs/{id}/billing/plan', () => {
  it('moves an org to a plan: the old subscription ends, the new one starts, the audit row lands', async () => {
    const p = await people();
    const res = await call('POST', planPath(p.orgId), p.root, PLAN);
    expect(res.status).toBe(200);
    const body = (await res.json()) as OrgBillingDto;
    expect(body.billable).toBe(true);
    expect(body.subscription).toMatchObject({
      planId: 'business',
      interval: 'year',
      changeKind: 'admin',
      status: 'active',
    });
    const subs = await all<{ plan_id: string; status: string; previous_id: string | null }>(
      rk.kit.env.DB,
      'SELECT plan_id, status, previous_id FROM billing_subscriptions WHERE org_id = ? ORDER BY starts_at, plan_id',
      [p.orgId],
    );
    expect(subs.map((s) => [s.plan_id, s.status]).sort()).toEqual([
      ['business', 'active'],
      ['legacy', 'ended'],
    ]);
    const audit = await first<{ detail: string }>(
      rk.kit.env.DB,
      "SELECT detail FROM audit_log WHERE action = 'org.billing_plan_set' AND org_id = ?",
      [p.orgId],
    );
    expect(JSON.parse(audit?.detail ?? '{}')).toMatchObject({
      plan: { from: 'legacy', to: 'business' },
      note: 'Agreed on a call',
    });
  });

  it('writes the first advance as a one-off with the plan, once (S1 M4)', async () => {
    const p = await people();
    expect((await call('POST', planPath(p.orgId), p.root, PLAN)).status).toBe(200);
    const sub = await first<{ id: string }>(
      rk.kit.env.DB,
      "SELECT id FROM billing_subscriptions WHERE org_id = ? AND status = 'active'",
      [p.orgId],
    );
    const rows = await all<{ id: string; period_key: string; total_minor: number }>(
      rk.kit.env.DB,
      "SELECT id, period_key, total_minor FROM billing_statements WHERE org_id = ? AND kind = 'one_off'",
      [p.orgId],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.period_key).toBe(`plan:${sub?.id}`);
    expect(rows[0]?.total_minor).toBeGreaterThan(0);
    const lines = await all<{ timing: string; kind: string }>(
      rk.kit.env.DB,
      'SELECT timing, kind FROM billing_statement_lines WHERE statement_id = ?',
      [rows[0]?.id],
    );
    expect(lines.some((l) => l.kind === 'plan')).toBe(true);
    expect(lines.every((l) => l.timing === 'advance')).toBe(true);
    expect((await call('POST', planPath(p.orgId), p.root, PLAN)).status).toBe(200);
    expect(
      await first(
        rk.kit.env.DB,
        "SELECT COUNT(*) AS n FROM billing_statements WHERE org_id = ? AND kind = 'one_off' HAVING n > 1",
        [p.orgId],
      ),
    ).toBeNull();
  });

  it('does nothing when the plan stands', async () => {
    const p = await people();
    await call('POST', planPath(p.orgId), p.root, PLAN);
    const again = await call('POST', planPath(p.orgId), p.root, PLAN);
    expect(again.status).toBe(200);
    const n = await first<{ n: number }>(
      rk.kit.env.DB,
      'SELECT count(*) AS n FROM billing_subscriptions WHERE org_id = ?',
      [p.orgId],
    );
    expect(n?.n).toBe(2);
  });

  it('refuses an unknown plan and an unknown org', async () => {
    const p = await people();
    expect((await call('POST', planPath(p.orgId), p.root, { ...PLAN, plan: 'nope' })).status).toBe(
      422,
    );
    expect((await call('POST', planPath('nope'), p.root, PLAN)).status).toBe(404);
  });

  it('refuses a quoted plan: it comes through a quote (S1 re-check 4)', async () => {
    const p = await people();
    const res = await call('POST', planPath(p.orgId), p.root, { ...PLAN, plan: 'enterprise' });
    expect(res.status).toBe(422);
    expect(await res.text()).toContain('PLAN_QUOTED');
    const n = await first<{ n: number }>(
      rk.kit.env.DB,
      'SELECT count(*) AS n FROM billing_subscriptions WHERE org_id = ?',
      [p.orgId],
    );
    expect(n?.n).toBe(1);
  });

  it('refuses an org admin and a Platform key without the money scope', async () => {
    const p = await people();
    expect((await call('POST', planPath(p.orgId), p.admin, PLAN)).status).toBe(403);
    const noMoney = fake.platformKey({ scopes: ['platform:billing'] });
    const res = await call('POST', planPath(p.orgId), noMoney, PLAN);
    expect(res.status).toBe(403);
    expect(((await res.json()) as { code: string }).code).toBe('MONEY_SCOPE_REQUIRED');
    const noScope = fake.platformKey({ scopes: ['platform:billing.money'] });
    expect((await call('POST', planPath(p.orgId), noScope, PLAN)).status).toBe(403);
  });

  it('admits a Platform key with both scopes', async () => {
    const p = await people();
    const key = fake.platformKey({ scopes: ['platform:billing', 'platform:billing.money'] });
    expect((await call('POST', planPath(p.orgId), key, PLAN)).status).toBe(200);
  });

  it('asks a stale session to sign in again', async () => {
    const p = await people();
    const root = await rk.platform();
    const stale = fake.session({
      userId: root.userId,
      roles: ['admin', 'user'],
      authTime: rk.kit.clock.now() - 60 * 60_000,
    });
    const res = await call('POST', planPath(p.orgId), stale, PLAN);
    expect(res.status).toBe(403);
    expect(((await res.json()) as { code: string }).code).toBe('STEP_UP_REQUIRED');
  });
});

describe('every org has an account', () => {
  it('has one account and one active subscription per org', async () => {
    await people();
    const rows = await all<{ id: string; accounts: number; subs: number }>(
      rk.kit.env.DB,
      `SELECT o.id,
         (SELECT count(*) FROM billing_accounts a WHERE a.org_id = o.id) AS accounts,
         (SELECT count(*) FROM billing_subscriptions s WHERE s.org_id = o.id AND s.status = 'active') AS subs
       FROM orgs o`,
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect([r.id, r.accounts, r.subs]).toEqual([r.id, 1, 1]);
  });
});

describe('the first advance of a plan set (S1 R1)', () => {
  const DAY = 86_400_000;
  // 28 June 2030, noon in Los Angeles: three local days of 30 are left.
  const DAY_28 = Date.UTC(2030, 5, 28, 19);
  const monthly = (plan: string) => planOf(CATALOG_V1, plan as never)?.monthlyMinor ?? 0;
  /** A platform session signed in at the clock's now: a plan set asks for a recent sign-in. */
  const freshRoot = async () =>
    fake.session({
      userId: (await rk.platform()).userId,
      roles: ['admin', 'user'],
      authTime: rk.kit.clock.now(),
    });
  const month = (plan: string) => ({ plan, interval: 'month' as const });
  const oneOffs = (orgId: string) =>
    all<{ id: string; total_minor: number }>(
      rk.kit.env.DB,
      "SELECT id, total_minor FROM billing_statements WHERE org_id = ? AND kind = 'one_off' ORDER BY created_at, id",
      [orgId],
    );

  it('bills the rest of the month from the local start day, 3 of 30 on the 28th', async () => {
    rk.kit.clock.set(DAY_28);
    const p = await people();
    const root = await freshRoot();
    expect((await call('POST', planPath(p.orgId), root, month('standard'))).status).toBe(200);
    const rows = await oneOffs(p.orgId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.total_minor).toBe(prorate(monthly('standard'), 3, 30));
  });

  it('writes no one-off for a move between billable plans', async () => {
    rk.kit.clock.set(DAY_28);
    const p = await people();
    const root = await freshRoot();
    await call('POST', planPath(p.orgId), root, month('standard'));
    rk.kit.clock.set(DAY_28 + DAY);
    const next = await freshRoot();
    expect((await call('POST', planPath(p.orgId), next, month('business'))).status).toBe(200);
    expect(await oneOffs(p.orgId)).toHaveLength(1);
  });

  it('bills month M once across the later close: the one-off, then only M+1 in advance', async () => {
    const zone = 'America/Los_Angeles';
    rk.kit.clock.set(DAY_28 - 20 * DAY);
    const p = await people();
    rk.kit.clock.set(DAY_28);
    const root = await freshRoot();
    await seedUsage(rk, p.orgId, zone, '2030-06', 2);
    await call('POST', planPath(p.orgId), root, month('standard'));
    rk.kit.clock.set(dueAfter(periodOf('2030-06', zone)));
    expect(await closeOne(jobCtxOf(rk.kit), p.orgId)).toBe('closed');
    const rows = await statementsOf(rk, p.orgId);
    const period = rows.find((r) => r.kind === 'period');
    expect(period).toBeDefined();
    const planAdvance = async (id: string) =>
      (await linesOf(rk, id))
        .filter((l) => l.kind === 'plan' && l.timing === 'advance')
        .reduce((n, l) => n + l.amount_minor, 0);
    expect(await planAdvance(period?.id ?? '')).toBe(monthly('standard'));
    const [oneOff] = await oneOffs(p.orgId);
    expect(await planAdvance(oneOff?.id ?? '')).toBe(prorate(monthly('standard'), 3, 30));
    // The one-off bills the rest of M: the close adds no proration from the non-billable start (S1 R5).
    const periodLines = await linesOf(rk, period?.id ?? '');
    expect(periodLines.filter((l) => l.kind === 'proration')).toEqual([]);
    const arrears = periodLines
      .filter((l) => l.timing === 'arrears')
      .reduce((n, l) => n + l.amount_minor, 0);
    const periodTotal = (
      await first<{ total_minor: number }>(
        rk.kit.env.DB,
        'SELECT total_minor FROM billing_statements WHERE id = ?',
        [period?.id ?? ''],
      )
    )?.total_minor;
    expect(periodTotal).toBe(monthly('standard') + arrears);
    expect((periodTotal ?? 0) + (oneOff?.total_minor ?? 0)).toBe(
      prorate(monthly('standard'), 3, 30) + monthly('standard') + arrears,
    );
  });

  it('still prorates a later move between billable plans in the same month (S1 R5)', async () => {
    const zone = 'America/Los_Angeles';
    rk.kit.clock.set(DAY_28 - 20 * DAY);
    const p = await people();
    rk.kit.clock.set(DAY_28);
    const root = await freshRoot();
    await seedUsage(rk, p.orgId, zone, '2030-06', 2);
    await call('POST', planPath(p.orgId), root, month('standard'));
    rk.kit.clock.set(DAY_28 + DAY);
    const next = await freshRoot();
    expect((await call('POST', planPath(p.orgId), next, month('business'))).status).toBe(200);
    rk.kit.clock.set(dueAfter(periodOf('2030-06', zone)));
    expect(await closeOne(jobCtxOf(rk.kit), p.orgId)).toBe('closed');
    const period = (await statementsOf(rk, p.orgId)).find((r) => r.kind === 'period');
    const prorations = (await linesOf(rk, period?.id ?? '')).filter((l) => l.kind === 'proration');
    expect(prorations).toHaveLength(1);
    expect(prorations[0]?.amount_minor).toBe(
      prorate(monthly('business') - monthly('standard'), 2, 30),
    );
  });

  it('writes no one-off when the same plan moves to a newer catalog, or is posted again', async () => {
    rk.kit.clock.set(DAY_28);
    const p = await people();
    const root = await freshRoot();
    await call('POST', planPath(p.orgId), root, month('standard'));
    await call('POST', planPath(p.orgId), root, month('standard'));
    expect(await oneOffs(p.orgId)).toHaveLength(1);
    const { DB } = rk.kit.env;
    await run(
      DB,
      "INSERT INTO catalog_versions (version, status, doc_json, created_at) SELECT 8, 'draft', doc_json, created_at FROM catalog_versions WHERE version = 1",
      [],
    );
    await run(
      DB,
      `INSERT INTO catalog_plans (version, id, name, rank, monthly_minor, annual_minor, sellable, quoted, billable, quote_floor_minor, icon_key)
       SELECT 8, id, name, rank, monthly_minor, annual_minor, sellable, quoted, billable, quote_floor_minor, icon_key FROM catalog_plans WHERE version = 1`,
      [],
    );
    await run(
      DB,
      "UPDATE catalog_versions SET status = 'published', published_at = created_at WHERE version = 8",
      [],
    );
    rk.kit.clock.set(DAY_28 + DAY);
    const next = await freshRoot();
    expect((await call('POST', planPath(p.orgId), next, month('standard'))).status).toBe(200);
    const sub = await first<{ catalog_version: number }>(
      DB,
      "SELECT catalog_version FROM billing_subscriptions WHERE org_id = ? AND status = 'active'",
      [p.orgId],
    );
    expect(sub?.catalog_version).toBe(8);
    expect(await oneOffs(p.orgId)).toHaveLength(1);
  });
});
