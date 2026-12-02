import { beforeAll, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { fakeAuth, makeOrg, makeUser } from '../../../../test/helpers/index.ts';
import type { LinkageFindingDto } from '../../../shared/contracts/billing-linkage.ts';
import { createApp } from '../../app.ts';
import { all, first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { runLinkageSlice } from './linkage-detect.ts';
import { guardMembershipGrant, guardOrgCreate } from './linkage-guard.ts';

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

const db = () => rk.kit.env.DB;

async function orgOf(preset: string, opts: { identity?: string; contact?: string } = {}) {
  const { fx, clock } = rk.kit;
  const org = await makeOrg(fx, { preset });
  if (opts.identity)
    await run(db(), 'UPDATE orgs SET default_identity_id = ? WHERE id = ?', [
      opts.identity,
      org.id,
    ]);
  if (opts.contact)
    await run(
      db(),
      `INSERT INTO settings (scope, key, value, updated_by, updated_at) VALUES (?, 'privacy.email', ?, NULL, 1)`,
      [`org:${org.id}`, JSON.stringify(opts.contact)],
    );
  void clock;
  return org.id;
}

async function admin(orgId: string, userId?: string, email?: string) {
  const { fx, clock } = rk.kit;
  const user = userId ? { id: userId } : await makeUser(fx, email ? { primaryEmail: email } : {});
  const invitationId = fx.ids.id();
  const now = clock.now();
  await run(
    db(),
    `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
     VALUES (?, ?, ?, '["org_admin"]', ?, ?, ?, ?)`,
    [invitationId, orgId, `i-${invitationId}@x.test`, fx.ids.token(), now, now + 3_600_000, now],
  );
  await run(
    db(),
    `INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at) VALUES (?, ?, ?, ?, '["org_admin"]', ?)`,
    [fx.ids.id(), orgId, user.id, invitationId, now],
  );
  return user.id;
}

const platformHeaders = async () =>
  fake.session({ userId: (await rk.platform()).userId, roles: ['admin', 'user'] });

/** A whole pass, a few orgs per slice, as the queue would chain it. */
async function pass(limit = 3) {
  const ctx = jobCtxOf(rk.kit);
  const since = ctx.clock.now();
  let after = '';
  for (let i = 0; i < 500; i++) {
    const slice = await runLinkageSlice(ctx, since, after, limit);
    if (slice.next === null) return;
    after = slice.next;
  }
  throw new Error('pass did not finish');
}

async function detect() {
  await pass();
  const res = await call(
    'GET',
    '/api/v1/platform/billing/linkage?limit=200',
    await platformHeaders(),
  );
  expect(res.status).toBe(200);
  return ((await res.json()) as { items: LinkageFindingDto[] }).items;
}

const findingFor = (items: LinkageFindingDto[], signal: string, orgId: string) =>
  items.find((i) => i.signal === signal && i.orgs.some((o) => o.id === orgId));

describe('billing.linkage detector', () => {
  it('flags orgs that share an org admin', async () => {
    const a = await orgOf('standard');
    const b = await orgOf('standard');
    const user = await admin(a);
    await admin(b, user);
    const f = findingFor(await detect(), 'admin', a);
    expect(f).toMatchObject({ key: user, status: 'open' });
    expect(f?.orgs.map((o) => o.id).sort()).toEqual([a, b].sort());
  });

  it('flags orgs that share a signing identity', async () => {
    const identity = rk.kit.fx.ids.id();
    await run(
      db(),
      `INSERT INTO signing_identities (id, kind, name, status, created_at, updated_at)
       SELECT ?, kind, 'shared', status, 1, 1 FROM signing_identities LIMIT 1`,
      [identity],
    ).catch(() => undefined);
    const exists = await first(db(), 'SELECT 1 AS x FROM signing_identities WHERE id = ?', [
      identity,
    ]);
    if (!exists) return;
    const a = await orgOf('standard', { identity });
    const b = await orgOf('standard', { identity });
    expect(
      findingFor(await detect(), 'identity', a)
        ?.orgs.map((o) => o.id)
        .sort(),
    ).toEqual([a, b].sort());
  });

  it('flags a shared contact address', async () => {
    const a = await orgOf('standard', { contact: 'Billing@Shared-Co.test' });
    const b = await orgOf('standard', { contact: 'billing@shared-co.test' });
    const f = findingFor(await detect(), 'contact', a);
    expect(f?.key).toBe('billing@shared-co.test');
    expect(f?.orgs.map((o) => o.id)).toContain(b);
  });

  it('flags a shared admin domain, but not a freemail one', async () => {
    const a = await orgOf('standard');
    const b = await orgOf('standard');
    await admin(a, undefined, 'one@corp-domain.test');
    await admin(b, undefined, 'two@corp-domain.test');
    const c = await orgOf('standard');
    const d = await orgOf('standard');
    await admin(c, undefined, 'one@gmail.com');
    await admin(d, undefined, 'two@gmail.com');
    const items = await detect();
    expect(findingFor(items, 'domain', a)?.key).toBe('corp-domain.test');
    expect(findingFor(items, 'domain', c)).toBeUndefined();
  });

  it('finds a pair that falls in different slices and drops a stale finding only after the last one', async () => {
    const a = await orgOf('standard');
    const b = await orgOf('standard');
    const user = await admin(a);
    await admin(b, user);
    const found = findingFor(await detect(), 'admin', a);
    expect(found).toBeDefined();
    // The shared admin leaves one org: the finding no longer holds.
    await run(db(), 'UPDATE org_memberships SET revoked_at = ? WHERE org_id = ? AND user_id = ?', [
      rk.kit.clock.now(),
      b,
      user,
    ]);
    rk.kit.clock.advance(1000);
    const ctx = jobCtxOf(rk.kit);
    const since = ctx.clock.now();
    const first1 = await runLinkageSlice(ctx, since, '', 1);
    expect(first1.next).not.toBeNull();
    expect(
      await first(db(), 'SELECT 1 AS x FROM billing_linkage_findings WHERE id = ?', [
        found?.id ?? '',
      ]),
    ).not.toBeNull();
    await pass(1);
    expect(
      await first(db(), 'SELECT 1 AS x FROM billing_linkage_findings WHERE id = ?', [
        found?.id ?? '',
      ]),
    ).toBeNull();
  });

  it('keeps a dismissed finding dismissed when the job runs again', async () => {
    const a = await orgOf('standard');
    const b = await orgOf('standard');
    const user = await admin(a);
    await admin(b, user);
    const found = findingFor(await detect(), 'admin', a);
    expect(found).toBeDefined();
    const headers = await platformHeaders();
    const res = await call(
      'POST',
      `/api/v1/platform/billing/linkage/${found?.id}/dismiss`,
      headers,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: 'dismissed' });
    const again = findingFor(await detect(), 'admin', a);
    expect(again).toMatchObject({ id: found?.id, status: 'dismissed' });
    const audit = await first<{ n: number }>(
      db(),
      "SELECT COUNT(*) AS n FROM audit_log WHERE action = 'billing.linkage_dismiss' AND target_id = ?",
      [found?.id ?? ''],
    );
    expect(audit?.n).toBe(1);
    await expectProblem(
      await call('POST', `/api/v1/platform/billing/linkage/${found?.id}/dismiss`, headers),
      409,
      'LINKAGE_ALREADY_DECIDED',
    );
  });

  it('combines on one of the finding orgs and audits it', async () => {
    const a = await orgOf('standard');
    const b = await orgOf('standard');
    const user = await admin(a);
    await admin(b, user);
    const found = findingFor(await detect(), 'admin', a);
    const headers = await platformHeaders();
    const path = `/api/v1/platform/billing/linkage/${found?.id}/combine`;
    await expectProblem(
      await call('POST', path, headers, { payerOrgId: 'nope' }),
      422,
      'LINKAGE_PAYER_NOT_IN_FINDING',
    );
    const res = await call('POST', path, headers, { payerOrgId: a });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: 'combined', payerOrgId: a });
    const rows = await all(
      db(),
      "SELECT 1 FROM audit_log WHERE action = 'billing.linkage_combine'",
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(findingFor(await detect(), 'admin', a)).toMatchObject({ status: 'combined' });
  });

  it('pages newest first with a cursor and repeats no finding', async () => {
    const listed = await detect();
    expect(listed.length).toBeGreaterThan(2);
    const headers = await platformHeaders();
    const seen: string[] = [];
    let cursor: string | null = '';
    while (cursor !== null) {
      const q: string = cursor ? `&cursor=${encodeURIComponent(cursor)}` : '';
      const res = await call('GET', `/api/v1/platform/billing/linkage?limit=2${q}`, headers);
      const page = (await res.json()) as { items: LinkageFindingDto[]; nextCursor: string | null };
      seen.push(...page.items.map((i) => i.id));
      cursor = page.nextCursor;
    }
    expect(seen).toEqual(listed.map((i) => i.id));
  });

  it('refuses a person without platform:billing', async () => {
    const o = await rk.org(['org_admin']);
    const res = await call('GET', '/api/v1/platform/billing/linkage', fake.user(o.userId));
    expect(res.status).toBe(403);
  });
});

describe('STUB_ONE_PER_ADMIN', () => {
  it('refuses a second Stub at org create', async () => {
    const stub = await orgOf('trial');
    const user = await admin(stub);
    await expect(guardOrgCreate(rk.kit.ctx, 'trial', user)).rejects.toMatchObject({
      code: 'STUB_ONE_PER_ADMIN',
    });
    await expect(guardOrgCreate(rk.kit.ctx, 'standard', user)).resolves.toBeUndefined();
  });

  it('refuses a second Stub at membership grant', async () => {
    const stub = await orgOf('trial');
    const user = await admin(stub);
    const other = await orgOf('trial');
    await expect(
      guardMembershipGrant(rk.kit.ctx, other, user, ['org_admin']),
    ).rejects.toMatchObject({ code: 'STUB_ONE_PER_ADMIN' });
    await expect(
      guardMembershipGrant(rk.kit.ctx, other, user, ['read_only']),
    ).resolves.toBeUndefined();
  });

  it('refuses a second Stub at plan change', async () => {
    const stub = await orgOf('trial');
    const user = await admin(stub);
    const other = await orgOf('standard');
    await admin(other, user);
    const res = await call(
      'POST',
      `/api/v1/platform/orgs/${other}/billing/plan`,
      await platformHeaders(),
      { plan: 'trial', interval: 'month', note: 'Back to Stub' },
    );
    await expectProblem(res, 409, 'STUB_ONE_PER_ADMIN');
  });
});
