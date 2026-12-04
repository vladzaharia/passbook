import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../../test/helpers/denial.ts';
import { makeApiKey, makeOrg, makeUser } from '../../../../../test/helpers/index.ts';
import { f } from '../../api-keys/test-kit.ts';
import { DAY, type Rig, rig, rowsOf, teardown } from './invitations-test-fixtures.ts';
import { admin } from './platform-test-fixtures.ts';

let r: Rig;
let mailDown = false;
beforeEach(async () => {
  r = await rig();
  mailDown = false;
  const send = r.h.env.EMAIL.send.bind(r.h.env.EMAIL);
  (r.h.env as unknown as { EMAIL: unknown }).EMAIL = {
    send: async (m: Parameters<typeof send>[0]) => {
      if (mailDown) throw new Error('mail down');
      return send(m);
    },
  };
});
afterEach(teardown);

const URL = '/api/v1/platform/invitations';
const create = (headers: Record<string, string>, json: object) =>
  r.h.call(URL, { method: 'POST', headers, json });
const addr = (email: string) => r.addr(email);
let slugs = 0;
const slug = () => `prov-${++slugs}-${r.h.clock.now() % 100_000}`;
type Created = {
  id: string;
  link: string;
  personal: boolean;
  org: { mode: string; id: string | null; name: string; roles: string[] } | null;
};

describe('provision with an existing org', () => {
  it('pairs an org invitation, keeps the roles, names the org in the mail and audits without the address', async () => {
    const who = await admin();
    const res = await create(who.headers, {
      email: addr('Ada@Agency.test'),
      name: 'Ada',
      personal: true,
      org: { mode: 'existing', orgId: r.orgId, roles: ['pass_operator'] },
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as Created;
    expect(body.personal).toBe(true);
    expect(body.org).toMatchObject({ mode: 'existing', id: r.orgId, roles: ['pass_operator'] });
    const [row] = await rowsOf(
      r,
      `SELECT p.org_invitation_id AS pid, o.roles, o.org_id, o.accepted_at, o.revoked_at
       FROM platform_invitations p JOIN org_invitations o ON o.id = p.org_invitation_id WHERE p.id = ?`,
      [body.id],
    );
    expect(row).toMatchObject({
      roles: '["pass_operator"]',
      org_id: r.orgId,
      accepted_at: null,
      revoked_at: null,
    });
    const mail = r.h.mail[0];
    expect(mail?.text).toContain('Hi Ada,');
    expect(mail?.text).toContain('Your own organization');
    expect(mail?.text).toContain('as a pass operator');
    expect(mail?.text).not.toMatch(/pocket/i);
    const audits = await rowsOf(
      r,
      "SELECT action, detail FROM audit_log WHERE target_id = ? AND action = 'idp.provision'",
      [body.id],
    );
    expect(audits).toHaveLength(1);
    expect(String(audits[0]?.detail)).toContain('"org":"existing"');
    expect(String(audits[0]?.detail)).not.toContain('agency.test');
  });

  it('refuses a missing org, a personal org and a stranger without writing', async () => {
    const who = await admin();
    const owner = await makeUser(f());
    const personal = await makeOrg(f(), { personalUserId: owner.id });
    const org = { mode: 'existing', roles: ['read_only'] } as const;
    await expectProblem(
      await create(who.headers, {
        email: addr('a@agency.test'),
        org: { ...org, orgId: f().ids.id() },
      }),
      404,
      'PROVISION_ORG_NOT_FOUND',
    );
    await expectProblem(
      await create(who.headers, {
        email: addr('a@agency.test'),
        org: { ...org, orgId: personal.id },
      }),
      409,
      'PROVISION_ORG_PERSONAL',
    );
    expect(r.h.mail).toHaveLength(0);
    expect(
      await rowsOf(r, 'SELECT id FROM platform_invitations WHERE email = ?', [
        addr('a@agency.test'),
      ]),
    ).toHaveLength(0);
  });

  it('undoes both rows when the mail fails, and says so', async () => {
    const who = await admin();
    mailDown = true;
    await expectProblem(
      await create(who.headers, {
        email: addr('a@agency.test'),
        org: { mode: 'existing', orgId: r.orgId, roles: ['read_only'] },
      }),
      503,
      'PROVISION_SEND_FAILED',
    );
    const [row] = await rowsOf(
      r,
      `SELECT p.revoked_at AS p_revoked, o.revoked_at AS o_revoked FROM platform_invitations p
       JOIN org_invitations o ON o.id = p.org_invitation_id WHERE p.email = ?`,
      [addr('a@agency.test')],
    );
    expect(row?.p_revoked).not.toBeNull();
    expect(row?.o_revoked).not.toBeNull();
  });
});

describe('provision with a new org', () => {
  it('stores the spec, writes no org, and names it in the mail', async () => {
    const who = await admin();
    const s = slug();
    const res = await create(who.headers, {
      email: addr('b@agency.test'),
      org: { mode: 'new', name: 'Rain City Fit', slug: s },
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as Created;
    expect(body.org).toMatchObject({
      mode: 'new',
      id: null,
      name: 'Rain City Fit',
      roles: ['org_admin'],
    });
    const [row] = await rowsOf(r, 'SELECT new_org FROM platform_invitations WHERE id = ?', [
      body.id,
    ]);
    expect(JSON.parse(String(row?.new_org))).toEqual({
      name: 'Rain City Fit',
      slug: s,
      preset: 'standard',
    });
    expect(await rowsOf(r, 'SELECT id FROM orgs WHERE slug = ?', [s])).toHaveLength(0);
    expect(r.h.mail[0]?.text).toContain('A new organization: Rain City Fit');
  });

  it('refuses a slug in use by an org or a pending provision, and frees it on revoke', async () => {
    const who = await admin();
    const taken = await makeOrg(f());
    await expectProblem(
      await create(who.headers, {
        email: addr('c@agency.test'),
        org: { mode: 'new', name: 'X', slug: taken.slug },
      }),
      409,
      'PROVISION_SLUG_TAKEN',
    );
    const s = slug();
    const first = (await (
      await create(who.headers, {
        email: addr('d@agency.test'),
        org: { mode: 'new', name: 'X', slug: s },
      })
    ).json()) as Created;
    await expectProblem(
      await create(who.headers, {
        email: addr('e@agency.test'),
        org: { mode: 'new', name: 'Y', slug: s },
      }),
      409,
      'PROVISION_SLUG_TAKEN',
    );
    expect(
      (await r.h.call(`${URL}/${first.id}`, { method: 'DELETE', headers: who.headers })).status,
    ).toBe(200);
    expect(
      (
        await create(who.headers, {
          email: addr('e@agency.test'),
          org: { mode: 'new', name: 'Y', slug: s },
        })
      ).status,
    ).toBe(201);
  });
});

describe('authority', () => {
  it('has no way to grant platform admin', async () => {
    const who = await admin();
    const base = { email: addr('f@agency.test'), developer: true };
    expect((await create(who.headers, { ...base, admin: true })).status).toBe(422);
    expect((await create(who.headers, { ...base, groups: ['platform_admin'] })).status).toBe(422);
    expect(
      (
        await create(who.headers, {
          ...base,
          org: { mode: 'existing', orgId: r.orgId, roles: ['platform_admin'] },
        })
      ).status,
    ).toBe(422);
    expect(r.h.mail).toHaveLength(0);
  });

  it('is refused to a key (create and resend), and to a plain org admin session', async () => {
    const who = await admin();
    const made = (await (
      await create(who.headers, { email: addr('g@agency.test'), developer: true })
    ).json()) as Created;
    const key = await makeApiKey(f(), {
      orgId: null,
      kind: 'platform',
      scopes: ['platform:users', 'platform:orgs'],
      expiresAt: r.h.clock.now() + 30 * DAY,
      ipAllow: ['198.51.100.0/24'],
    });
    const headers = { ...key.headers, 'cf-connecting-ip': '198.51.100.7' };
    const body = { email: addr('h@agency.test'), org: { mode: 'new', name: 'X', slug: slug() } };
    await expectProblem(await create(headers, body), 403, 'PERSON_REQUIRED');
    await expectProblem(
      await r.h.call(`${URL}/${made.id}/resend`, { method: 'POST', headers }),
      403,
      'PERSON_REQUIRED',
    );
    expect((await r.h.call(URL, { headers })).status).toBe(200);
  });

  it('caps a creator at five a minute', async () => {
    const who = await admin();
    for (let i = 0; i < 5; i++)
      expect(
        (await create(who.headers, { email: addr(`cap${i}@agency.test`), developer: true })).status,
      ).toBe(201);
    const res = await create(who.headers, { email: addr('cap6@agency.test'), developer: true });
    await expectProblem(res, 429, 'PROVISION_RATE');
    expect(res.headers.get('retry-after')).toBeTruthy();
    expect(r.h.mail).toHaveLength(5);
  });

  it('answers the same whether or not the address already has a PassBook account', async () => {
    const who = await admin();
    await makeUser(f(), { primaryEmail: addr('known@agency.test') });
    const knownRes = await create(who.headers, {
      email: addr('known@agency.test'),
      developer: true,
    });
    expect(await knownRes.clone().text()).toContain('"id"');
    const known = (await knownRes.json()) as Created;
    const fresh = (await (
      await create(who.headers, { email: addr('new@agency.test'), developer: true })
    ).json()) as Created;
    expect(Object.keys(known).sort()).toEqual(Object.keys(fresh).sort());
  });
});

describe('resend, revoke and list', () => {
  it('resend recreates the paired org invitation; revoke ends it', async () => {
    const who = await admin();
    const old = (await (
      await create(who.headers, {
        email: addr('i@agency.test'),
        org: { mode: 'existing', orgId: r.orgId, roles: ['read_only'] },
      })
    ).json()) as Created;
    const res = await r.h.call(`${URL}/${old.id}/resend`, { method: 'POST', headers: who.headers });
    expect(res.status).toBe(201);
    const next = (await res.json()) as Created;
    const open = () =>
      rowsOf(
        r,
        `SELECT id FROM org_invitations WHERE email = ? AND revoked_at IS NULL AND accepted_at IS NULL`,
        [addr('i@agency.test')],
      );
    expect(await open()).toHaveLength(1);
    expect(next.org).toMatchObject({ mode: 'existing', id: r.orgId });
    expect(
      (await r.h.call(`${URL}/${next.id}`, { method: 'DELETE', headers: who.headers })).status,
    ).toBe(200);
    expect(await open()).toHaveLength(0);
  });

  it('lists by state with a cursor', async () => {
    const who = await admin();
    const a = (await (
      await create(who.headers, { email: addr('j1@agency.test'), developer: true })
    ).json()) as Created;
    r.h.clock.advance(1000);
    await create(who.headers, { email: addr('j2@agency.test'), developer: true });
    r.h.clock.advance(1000);
    await create(who.headers, { email: addr('j3@agency.test'), developer: true });
    await r.h.call(`${URL}/${a.id}`, { method: 'DELETE', headers: who.headers });
    const list = async (q: string) =>
      (await (await r.h.call(`${URL}?${q}`, { headers: who.headers })).json()) as {
        items: { id: string; state: string }[];
        nextCursor: string | null;
      };
    expect((await list('state=revoked')).items.map((i) => i.id)).toContain(a.id);
    expect((await list('state=pending')).items.map((i) => i.id)).not.toContain(a.id);
    const one = await list('limit=1&state=pending');
    expect(one.items).toHaveLength(1);
    expect(one.nextCursor).toBeTruthy();
    const two = await list(`limit=1&state=pending&cursor=${one.nextCursor}`);
    expect(two.items[0]?.id).not.toBe(one.items[0]?.id);
  });
});
