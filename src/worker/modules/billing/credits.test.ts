import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { fakeAuth, makeUser } from '../../../../test/helpers/index.ts';
import type {
  BillingCreditDto,
  BillingCreditListDto,
} from '../../../shared/contracts/billing-credits.ts';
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
afterEach(() => vi.restoreAllMocks());

const DAY = 86_400_000;
const NOTE = 'Refund for the March outage, ticket 4411';
const path = (orgId: string) => `/api/v1/platform/orgs/${orgId}/billing/credits`;
const call = (
  method: string,
  url: string,
  headers: Record<string, string>,
  body?: unknown,
  idem?: string,
) =>
  app.request(
    url,
    {
      method,
      headers: {
        ...headers,
        ...(idem ? { 'idempotency-key': idem } : {}),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    rk.kit.env,
  );
const input = (over: Record<string, unknown> = {}) => ({
  amountMinor: 2500,
  currency: 'usd',
  reason: 'goodwill',
  note: NOTE,
  expiresAt: null,
  ...over,
});
const codeOf = async (res: Response) => ((await res.json()) as { code: string }).code;
let n = 0;
const idem = () => `credit-${++n}`;

async function world() {
  const admin = await rk.org(['org_admin']);
  const root = await rk.platform();
  return {
    orgId: admin.orgId,
    orgAdmin: fake.user(admin.userId),
    rootUserId: root.userId,
    root: fake.session({ userId: root.userId, roles: ['admin', 'user'] }),
  };
}
const moneyKey = (keyId?: string) =>
  fake.platformKey({
    scopes: ['platform:billing', 'platform:billing.money'],
    ...(keyId ? { keyId } : {}),
  });
const rows = (orgId: string) =>
  all<{ id: string; note: string }>(
    rk.kit.env.DB,
    'SELECT id, note FROM billing_credits WHERE org_id = ?',
    [orgId],
  );

describe('POST /platform/orgs/{id}/billing/credits', () => {
  it('records a credit for a step-up session', async () => {
    const w = await world();
    const res = await call('POST', path(w.orgId), w.root, input(), idem());
    expect(res.status).toBe(201);
    const body = (await res.json()) as BillingCreditDto;
    expect(body).toMatchObject({
      orgId: w.orgId,
      amountMinor: 2500,
      remainingMinor: 2500,
      currency: 'usd',
      reason: 'goodwill',
      expiresAt: null,
      revokedAt: null,
      createdBy: { kind: 'user', id: w.rootUserId },
    });
    expect(await rows(w.orgId)).toHaveLength(1);
  });

  it('records a credit for a key with the money scope, and the audit row names the key and omits the note', async () => {
    const w = await world();
    const expiresAt = rk.kit.clock.now() + 30 * DAY;
    const res = await call(
      'POST',
      path(w.orgId),
      moneyKey('key-credit'),
      input({ expiresAt }),
      idem(),
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as BillingCreditDto;
    expect(body.createdBy.kind).toBe('api_key');
    expect(body.createdBy.id).not.toBe(w.rootUserId);
    expect(body.expiresAt).toBe(expiresAt);
    const audit = await first<{ actor_type: string; actor_id: string; detail: string }>(
      rk.kit.env.DB,
      "SELECT actor_type, actor_id, detail FROM audit_log WHERE action = 'billing.credit_create' AND org_id = ?",
      [w.orgId],
    );
    expect(audit).toMatchObject({ actor_type: 'api_key', actor_id: body.createdBy.id });
    expect(audit?.detail).not.toContain(NOTE);
    expect(JSON.parse(audit?.detail ?? '{}')).toEqual({
      amountMinor: 2500,
      currency: 'usd',
      reason: 'goodwill',
      expiresAt,
      idempotent: false,
    });
  });

  it('refuses a billing key without the money scope, and a money key without billing', async () => {
    const w = await world();
    const noMoney = fake.platformKey({ scopes: ['platform:billing'] });
    const res = await call('POST', path(w.orgId), noMoney, input(), idem());
    expect(res.status).toBe(403);
    expect(await codeOf(res)).toBe('MONEY_SCOPE_REQUIRED');
    const onlyMoney = fake.platformKey({ scopes: ['platform:billing.money'] });
    expect((await call('POST', path(w.orgId), onlyMoney, input(), idem())).status).toBe(403);
    expect(await rows(w.orgId)).toHaveLength(0);
  });

  it('asks a stale session to step up', async () => {
    const w = await world();
    const stale = fake.session({
      userId: w.rootUserId,
      roles: ['admin', 'user'],
      authTime: rk.kit.clock.now() - 60 * 60_000,
    });
    const res = await call('POST', path(w.orgId), stale, input(), idem());
    expect(res.status).toBe(403);
    expect(await codeOf(res)).toBe('STEP_UP_REQUIRED');
  });

  it('refuses an org admin and an org key', async () => {
    const w = await world();
    expect((await call('POST', path(w.orgId), w.orgAdmin, input(), idem())).status).toBe(403);
    const orgKey = fake.apiKey({ orgId: w.orgId, scopes: ['billing:read', 'billing:write'] });
    expect([401, 403, 404]).toContain(
      (await call('POST', path(w.orgId), orgKey, input(), idem())).status,
    );
    expect(await rows(w.orgId)).toHaveLength(0);
  });

  it('needs an Idempotency-Key', async () => {
    const w = await world();
    const res = await call('POST', path(w.orgId), w.root, input());
    expect(res.status).toBe(400);
    expect(await codeOf(res)).toBe('IDEMPOTENCY_KEY_REQUIRED');
  });

  it.each([
    ['zero', { amountMinor: 0 }],
    ['over the ceiling', { amountMinor: 10_000_001 }],
    ['fractional', { amountMinor: 10.5 }],
    ['eur', { currency: 'eur' }],
    ['an unknown reason', { reason: 'gift' }],
    ['an empty note', { note: '   ' }],
  ])('refuses %s', async (_name, over) => {
    const w = await world();
    expect((await call('POST', path(w.orgId), w.root, input(over), idem())).status).toBe(422);
    expect(await rows(w.orgId)).toHaveLength(0);
  });

  it('takes the ceiling', async () => {
    const w = await world();
    const res = await call(
      'POST',
      path(w.orgId),
      w.root,
      input({ amountMinor: 10_000_000 }),
      idem(),
    );
    expect(res.status).toBe(201);
  });

  it.each([
    ['under 24 hours', 23 * 3_600_000],
    ['in the past', -DAY],
    ['beyond 5 years', 5 * 365 * DAY + 3_600_000],
  ])('refuses an expiry %s', async (_name, offset) => {
    const w = await world();
    const res = await call(
      'POST',
      path(w.orgId),
      w.root,
      input({ expiresAt: rk.kit.clock.now() + offset }),
      idem(),
    );
    expect(res.status).toBe(422);
    expect(await codeOf(res)).toBe('CREDIT_EXPIRY_RANGE');
  });

  it('takes the expiry edges', async () => {
    const w = await world();
    const now = rk.kit.clock.now();
    for (const expiresAt of [now + DAY, now + 5 * 365 * DAY])
      expect((await call('POST', path(w.orgId), w.root, input({ expiresAt }), idem())).status).toBe(
        201,
      );
  });

  it('replays one row and one body, and refuses another body under the key', async () => {
    const w = await world();
    const key = idem();
    const first = await call('POST', path(w.orgId), w.root, input(), key);
    const again = await call('POST', path(w.orgId), w.root, input(), key);
    expect(again.status).toBe(201);
    expect(again.headers.get('idempotent-replayed')).toBe('true');
    expect(await again.json()).toEqual(await first.json());
    expect(await rows(w.orgId)).toHaveLength(1);
    const other = await call('POST', path(w.orgId), w.root, input({ amountMinor: 3000 }), key);
    expect(other.status).toBe(422);
    expect(await codeOf(other)).toBe('IDEMPOTENCY_KEY_REUSED');
    expect(await rows(w.orgId)).toHaveLength(1);
  });

  it('keeps the note and any email out of the log', async () => {
    const w = await world();
    const lines: string[] = [];
    for (const level of ['log', 'info', 'warn', 'error'] as const)
      vi.spyOn(console, level).mockImplementation((...args) => void lines.push(args.join(' ')));
    const res = await call(
      'POST',
      path(w.orgId),
      w.root,
      input({ note: 'Owed to ada@example.com' }),
      idem(),
    );
    expect(res.status).toBe(201);
    expect(lines.some((l) => l.includes('billing.credit_create'))).toBe(true);
    for (const l of lines) {
      expect(l).not.toContain('Owed to');
      expect(l).not.toMatch(/[\w.]+@[\w.]+/);
    }
  });

  it('refuses a personal org and an unknown org', async () => {
    const w = await world();
    const owner = await makeUser(rk.kit.fx);
    const personal = rk.kit.fx.ids.id();
    const now = rk.kit.clock.now();
    await run(
      rk.kit.env.DB,
      `INSERT INTO orgs (id, slug, name, personal_user_id, created_at, updated_at) VALUES (?, ?, 'Personal', ?, ?, ?)`,
      [personal, `org-${personal}`, owner.id, now, now],
    );
    const res = await call('POST', path(personal), w.root, input(), idem());
    expect(res.status).toBe(403);
    expect(await codeOf(res)).toBe('ORG_PERSONAL');
    expect((await call('POST', path('nope'), w.root, input(), idem())).status).toBe(404);
  });

  it('refuses a closed org', async () => {
    const w = await world();
    await run(rk.kit.env.DB, 'UPDATE orgs SET closed_at = ? WHERE id = ?', [1, w.orgId]);
    const res = await call('POST', path(w.orgId), w.root, input(), idem());
    expect(res.status).toBe(409);
    expect(await codeOf(res)).toBe('BILLING_ACCOUNT_CLOSED');
  });
});

describe('GET /platform/orgs/{id}/billing/credits', () => {
  it('lists the credits, newest first', async () => {
    const w = await world();
    await call('POST', path(w.orgId), w.root, input({ amountMinor: 100 }), idem());
    rk.kit.clock.advance?.(1000);
    await call('POST', path(w.orgId), w.root, input({ amountMinor: 200 }), idem());
    const key = fake.platformKey({ scopes: ['platform:billing'] });
    const res = await call('GET', path(w.orgId), key);
    expect(res.status).toBe(200);
    const body = (await res.json()) as BillingCreditListDto;
    expect(body.items.map((c) => c.amountMinor)).toEqual([200, 100]);
  });

  it('pages with a cursor, no row repeated or skipped, and refuses a malformed cursor', async () => {
    const w = await world();
    for (const amountMinor of [100, 200, 300]) {
      await call('POST', path(w.orgId), w.root, input({ amountMinor }), idem());
    }
    const key = fake.platformKey({ scopes: ['platform:billing'] });
    const first = (await (
      await call('GET', `${path(w.orgId)}?limit=2`, key)
    ).json()) as BillingCreditListDto & {
      nextCursor: string | null;
    };
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).toBeTruthy();
    const second = (await (
      await call('GET', `${path(w.orgId)}?limit=2&cursor=${first.nextCursor}`, key)
    ).json()) as BillingCreditListDto & { nextCursor: string | null };
    expect(second.items).toHaveLength(1);
    expect(second.nextCursor).toBeNull();
    const ids = [...first.items, ...second.items].map((c) => c.id);
    expect(new Set(ids).size).toBe(3);
    expect(ids).toEqual(
      ((await (await call('GET', path(w.orgId), key)).json()) as BillingCreditListDto).items.map(
        (c) => c.id,
      ),
    );
    expect((await call('GET', `${path(w.orgId)}?cursor=nope`, key)).status).toBe(422);
  });

  it('refuses an org admin and a key without the billing scope', async () => {
    const w = await world();
    expect((await call('GET', path(w.orgId), w.orgAdmin)).status).toBe(403);
    const other = fake.platformKey({ scopes: ['platform:catalog'] });
    expect((await call('GET', path(w.orgId), other)).status).toBe(403);
  });
});
