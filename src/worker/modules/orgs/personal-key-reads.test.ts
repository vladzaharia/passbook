// A platform key reads nothing of a personal org and cannot tell it exists: usage, identity moves, labels.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import {
  fixtures,
  makeApiKey,
  makeOrg,
  makeSession,
  makeUser,
} from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { harness, type TestHarness } from '../auth/test-support.ts';
import { orgEntitlementsRow } from './repo-entitlements.ts';

let h: TestHarness;
const f = () => fixtures(h.env, h.clock);
beforeEach(async () => {
  h = await harness();
});
afterEach(() => h.restore());

const P = '/api/v1/platform';
async function key(scopes: string[]) {
  const made = await makeApiKey(f(), {
    orgId: null,
    kind: 'platform',
    scopes,
    expiresAt: h.clock.now() + 30 * 86_400_000,
    ipAllow: ['198.51.100.0/24'],
  });
  return { ...made.headers, 'cf-connecting-ip': '198.51.100.7' };
}
const get = (path: string, headers: Record<string, string>) =>
  h.call(path, { method: 'GET', headers });
const personalOrg = async () =>
  (await makeOrg(f(), { personalUserId: (await makeUser(f())).id })).id;
const strip = ({ instance: _i, requestId: _r, ...rest }: Record<string, unknown>) => rest;

async function sameRefusal(headers: Record<string, string>, personal: string, unknown: string) {
  const a = await get(personal, headers);
  const b = await get(unknown, headers);
  expect(a.status).toBe(b.status);
  expect(a.status).toBeGreaterThanOrEqual(400);
  expect(strip((await a.json()) as Record<string, unknown>)).toEqual(
    strip((await b.json()) as Record<string, unknown>),
  );
}

describe('M2: usage of a personal org', () => {
  it.each(['usage', 'usage/daily?meter=emails'])(
    'answers %s as for an unknown org',
    async (tail) => {
      const k = await key(['platform:orgs']);
      const id = await personalOrg();
      await expectProblem(await get(`${P}/orgs/${id}/${tail}`, k), 404, 'ORG_NOT_FOUND');
      await sameRefusal(k, `${P}/orgs/${id}/${tail}`, `${P}/orgs/no-such-org/${tail}`);
    },
  );

  it('leaves an ordinary org to the key', async () => {
    const k = await key(['platform:orgs']);
    const { id } = await makeOrg(f());
    expect((await get(`${P}/orgs/${id}/usage`, k)).status).toBe(200);
  });
});

describe('M3: identity moves of a personal org', () => {
  async function move(orgId: string, tag: string) {
    await run(
      h.env.DB,
      `INSERT INTO pass_moves (id, op_id, org_id, mode, from_identity_id, to_identity_id, old_pass_id, new_pass_id, created_at, updated_at)
       VALUES (?, ?, ?, 'live', 'a', 'b', ?, ?, 1, 1)`,
      [`mv-${tag}`, `op-${tag}`, orgId, `old-${tag}`, `new-${tag}`],
    );
  }

  it('drops its rows from the list for a key and keeps them for a person', async () => {
    const k = await key(['platform:identities']);
    const personal = await personalOrg();
    const { id: ordinary } = await makeOrg(f());
    await move(personal, 'p');
    await move(ordinary, 'o');
    const ids = async (headers: Record<string, string>) =>
      (
        (await (await get(`${P}/apple/identity-moves`, headers)).json()) as {
          items: { id: string }[];
        }
      ).items.map((i) => i.id);
    expect(await ids(k)).toEqual(['mv-o']);
    const admin = (
      await makeSession(f(), { userId: (await makeUser(f())).id, roles: ['admin', 'user'] })
    ).headers;
    expect(await ids(admin)).toEqual(expect.arrayContaining(['mv-p', 'mv-o']));
  });

  it('answers the preview as for an unknown org', async () => {
    const k = await key(['platform:identities']);
    const id = await personalOrg();
    const q = (org: string) =>
      `${P}/apple/identity-moves/preview?orgId=${org}&fromIdentityId=platform`;
    await expectProblem(await get(q(id), k), 404, 'ORG_NOT_FOUND');
    await sameRefusal(k, q(id), q('no-such-org'));
  });
});

describe('write by a key', () => {
  it('answers a features write on a personal org as on an unknown org', async () => {
    const k = await key(['platform:orgs']);
    const put = (org: string) =>
      h.call(`${P}/orgs/${org}/entitlements`, {
        method: 'PUT',
        headers: k,
        json: { expectedRevision: 1, preset: 'trial', overrides: {} },
      });
    const a = await put(await personalOrg());
    const b = await put('no-such-org');
    await expectProblem(a, 404, 'ORG_NOT_FOUND');
    expect(b.status).toBe(a.status);
    expect(strip((await a.json()) as Record<string, unknown>)).toEqual(
      strip((await b.json()) as Record<string, unknown>),
    );
  });
});

describe('roles read by a key', () => {
  it('answers a personal org as an unknown org', async () => {
    const k = await key(['platform:orgs']);
    const id = await personalOrg();
    await expectProblem(await get(`/api/v1/orgs/${id}/roles`, k), 404, 'ORG_NOT_FOUND');
    await sameRefusal(k, `/api/v1/orgs/${id}/roles`, '/api/v1/orgs/no-such-org/roles');
  });
});

describe('entitlements write ordering', () => {
  it('answers the same for a personal org whatever preset the key names, before the money scope', async () => {
    const k = await key(['platform:orgs']);
    const id = await personalOrg();
    const stored = await orgEntitlementsRow(h.env.DB, id);
    const put = (org: string) =>
      h.call(`${P}/orgs/${org}/entitlements`, {
        method: 'PUT',
        headers: k,
        json: { expectedRevision: 1, preset: stored?.preset ?? 'trial', overrides: {} },
      });
    const a = await put(id);
    await expectProblem(a, 404, 'ORG_NOT_FOUND');
    const b = await put('no-such-org');
    expect(b.status).toBe(404);
    expect(strip((await a.json()) as Record<string, unknown>)).toEqual(
      strip((await b.json()) as Record<string, unknown>),
    );
  });
});
