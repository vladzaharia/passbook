import { beforeAll, describe, expect, it } from 'vitest';
import { makeOrg, makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { setupTenantTestAuth, type TenantTestAuth } from '../passes/tenant-test-fixtures.ts';
import { ACCESS, accessTemplate } from '../scan/access-test-fixtures.ts';
import { kit, setupActionFixture } from '../scan/act-test-fixtures.ts';
import { ORIGIN } from '../scan/test-kit.ts';
import { clearSettingsCache } from '../settings/service.ts';

type Hdrs = Record<string, string>;
let fake: TenantTestAuth;
let tpl: string;
let send: (method: string, path: string, headers: Hdrs, body?: unknown) => Promise<Response>;
const q = () => `orgId=${kit.org.id}`;
const email = (n: string) => `${n}-${kit.org.id.slice(-6)}@example.test`;

beforeAll(async () => {
  await setupActionFixture();
  tpl = await accessTemplate(ACCESS);
  fake = await setupTenantTestAuth(kit);
  const app = createApp({ stores: fake.stores, clock: kit.clock });
  send = (method, path, headers, body) =>
    Promise.resolve(
      app.request(
        `${ORIGIN}/api/v1${path}`,
        {
          method,
          headers: { ...headers, 'content-type': 'application/json' },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        },
        kit.env,
      ),
    );
});

const file = async (kind: 'export' | 'erasure', who: string, headers: Hdrs = fake.admin()) => {
  await kit.scanPass(tpl, { plan: 'guest' }, { holderEmail: who });
  return send('POST', `/data-requests?${q()}`, headers, {
    kind,
    contactEmail: who,
    verifiedBy: 'in_person',
    note: 'asked at the desk',
  });
};

describe('admin data requests', () => {
  it('files, shows the email to a manager and refuses a duplicate', async () => {
    const who = email('dup');
    const res = await file('erasure', who);
    expect(res.status).toBe(201);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      state: 'open',
      passCount: 1,
      contactEmail: who,
      verifiedBy: 'in_person',
      overdue: false,
    });
    const again = await send('POST', `/data-requests?${q()}`, fake.admin(), {
      kind: 'erasure',
      contactEmail: who,
      verifiedBy: 'in_person',
    });
    expect(again.status).toBe(409);
    expect(((await again.json()) as { code: string }).code).toBe('DATA_REQUEST_DUPLICATE');
  });

  it('refuses a person with no passes', async () => {
    const res = await send('POST', `/data-requests?${q()}`, fake.admin(), {
      kind: 'export',
      contactEmail: email('nobody'),
      verifiedBy: 'other',
    });
    expect(res.status).toBe(404);
  });

  it('hides the email from a read key and refuses a key without the scope', async () => {
    const who = email('readkey');
    const made = (await (await file('export', who)).json()) as { id: string };
    const read = await fake.apiKey({ orgId: kit.org.id, scopes: ['data-requests:read'] });
    const one = await send('GET', `/data-requests/${made.id}?${q()}`, read);
    expect(one.status).toBe(200);
    expect(((await one.json()) as { contactEmail: unknown }).contactEmail).toBeNull();
    const list = await send('GET', `/data-requests?${q()}&state=open`, read);
    expect(((await list.json()) as { items: { id: string }[] }).items.map((i) => i.id)).toContain(
      made.id,
    );
    const wrong = await fake.apiKey({ orgId: kit.org.id, scopes: ['passes:read'] });
    expect((await send('GET', `/data-requests?${q()}`, wrong)).status).toBe(403);
    expect((await send('POST', `/data-requests/${made.id}/decline?${q()}`, read, {})).status).toBe(
      403,
    );
    const other = await makeOrg(kit.fx);
    const stranger = await fake.apiKey({ orgId: other.id, scopes: ['data-requests:read'] });
    expect((await send('GET', `/data-requests?${q()}`, stranger)).status).toBe(403);
  });

  it('approves an erasure only at the version read, then it cannot be declined', async () => {
    const made = (await (await file('erasure', email('approve'))).json()) as {
      id: string;
      rowVersion: number;
    };
    const stale = await send('POST', `/data-requests/${made.id}/approve?${q()}`, fake.admin(), {
      rowVersion: made.rowVersion + 1,
    });
    expect(stale.status).toBe(409);
    const ok = await send('POST', `/data-requests/${made.id}/approve?${q()}`, fake.admin(), {
      rowVersion: made.rowVersion,
    });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ state: 'erasing', phase: 'passes', passCount: 1 });
    const late = await send('POST', `/data-requests/${made.id}/decline?${q()}`, fake.admin(), {
      reason: 'other',
      message: 'too late',
    });
    expect(late.status).toBe(409);
  });

  it('writes the export file and closes an export on approve', async () => {
    const made = (await (await file('export', email('export'))).json()) as {
      id: string;
      rowVersion: number;
    };
    const res = await send('POST', `/data-requests/${made.id}/approve?${q()}`, fake.admin(), {
      rowVersion: made.rowVersion,
    });
    expect(await res.json()).toMatchObject({ state: 'done', contactEmail: null });
    const object = await kit.env.BUCKET.get(`exports/${kit.org.id}/data-requests/${made.id}.json`);
    expect(object).not.toBeNull();
  });

  it('declines with a reason, and extends once', async () => {
    const a = (await (await file('export', email('decline'))).json()) as { id: string };
    const declined = await send('POST', `/data-requests/${a.id}/decline?${q()}`, fake.admin(), {
      reason: 'legal_obligation',
      message: 'Kept for tax law.',
    });
    expect(await declined.json()).toMatchObject({
      state: 'declined',
      declineReason: 'legal_obligation',
      contactEmail: null,
    });
    const b = (await (await file('erasure', email('extend'))).json()) as {
      id: string;
      dueAt: number;
    };
    const ext = await send('POST', `/data-requests/${b.id}/extend?${q()}`, fake.admin(), {
      message: 'Large account.',
      days: 30,
    });
    expect(await ext.json()).toMatchObject({ extended: true, dueAt: b.dueAt + 30 * 86_400_000 });
    const twice = await send('POST', `/data-requests/${b.id}/extend?${q()}`, fake.admin(), {
      message: 'Again.',
      days: 30,
    });
    expect(twice.status).toBe(409);
  });

  it('withdraws an open request', async () => {
    const a = (await (await file('export', email('withdraw'))).json()) as { id: string };
    const res = await send('POST', `/data-requests/${a.id}/withdraw?${q()}`, fake.admin());
    expect(await res.json()).toMatchObject({ state: 'withdrawn' });
  });
});

describe('holder data requests', () => {
  const holder = async () => {
    const user = await makeUser(kit.fx);
    const session = await makeSession(kit.fx, { userId: user.id, amr: 'magic_link' });
    const pass = await kit.scanPass(tpl, { plan: 'guest' }, { holderEmail: user.primaryEmail });
    await kit.env.DB.prepare('UPDATE passes SET owner_user_id = ? WHERE id = ?')
      .bind(user.id, pass.id)
      .run();
    return { ...session.headers, origin: 'https://wallet.test' } as Hdrs;
  };

  it('files an erasure that starts at once, once, and lists it', async () => {
    const h = await holder();
    const res = await send('POST', '/me/data-requests', h, { orgId: kit.org.id, kind: 'erasure' });
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({
      state: 'erasing',
      kind: 'erasure',
      exportReady: false,
    });
    const dup = await send('POST', '/me/data-requests', h, { orgId: kit.org.id, kind: 'erasure' });
    expect(dup.status).toBe(409);
    const list = (await (await send('GET', '/me/data-requests', h)).json()) as { items: unknown[] };
    expect(list.items).toHaveLength(1);
  });

  it('leaves an erasure open for an admin when the org turned auto-approve off', async () => {
    const h = await holder();
    await kit.env.DB.prepare(
      "INSERT INTO settings (scope, key, value, updated_at) VALUES (?, 'privacy.erasureAutoApprove', 'false', 1)",
    )
      .bind(`org:${kit.org.id}`)
      .run();
    try {
      clearSettingsCache(kit.env.DB);
      const res = await send('POST', '/me/data-requests', h, {
        orgId: kit.org.id,
        kind: 'erasure',
      });
      expect(await res.json()).toMatchObject({ state: 'open' });
    } finally {
      await kit.env.DB.prepare(
        "DELETE FROM settings WHERE key = 'privacy.erasureAutoApprove'",
      ).run();
      clearSettingsCache(kit.env.DB);
    }
  });

  it('withdraws an open export but not a running erasure', async () => {
    const h = await holder();
    const exp = (await (
      await send('POST', '/me/data-requests', h, { orgId: kit.org.id, kind: 'export' })
    ).json()) as { id: string };
    const gone = await send('POST', `/me/data-requests/${exp.id}/withdraw`, h);
    expect(await gone.json()).toMatchObject({ state: 'withdrawn' });
    const era = (await (
      await send('POST', '/me/data-requests', h, { orgId: kit.org.id, kind: 'erasure' })
    ).json()) as { id: string };
    expect((await send('POST', `/me/data-requests/${era.id}/withdraw`, h)).status).toBe(409);
  });

  it('refuses a holder with no passes in the org, and another holder`s request id', async () => {
    const user = await makeUser(kit.fx);
    const session = await makeSession(kit.fx, { userId: user.id, amr: 'magic_link' });
    const h = { ...session.headers, origin: 'https://wallet.test' } as Hdrs;
    const none = await send('POST', '/me/data-requests', h, { orgId: kit.org.id, kind: 'export' });
    expect(none.status).toBe(404);
    const mine = await holder();
    const made = (await (
      await send('POST', '/me/data-requests', mine, { orgId: kit.org.id, kind: 'export' })
    ).json()) as { id: string };
    expect((await send('POST', `/me/data-requests/${made.id}/withdraw`, h)).status).toBe(404);
  });
});
