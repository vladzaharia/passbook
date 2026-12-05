// Platform routes outside /orgs: a key sees nothing of a personal org and cannot tell it from an unknown one.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  fixtures,
  makeApiKey,
  makeOrg,
  makeSession,
  makeUser,
} from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { harness, type TestHarness } from '../auth/test-support.ts';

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
const personalOrg = async () =>
  (await makeOrg(f(), { personalUserId: (await makeUser(f())).id })).id;
const strip = ({ instance: _i, requestId: _r, ...rest }: Record<string, unknown>) => rest;

describe('other platform routes by a key', () => {
  it('drops the workflow runs of a personal org', async () => {
    const k = await key(['platform:status']);
    const personal = await personalOrg();
    const { id: ordinary } = await makeOrg(f());
    for (const [tag, org] of [
      ['p', personal],
      ['o', ordinary],
    ] as const)
      await run(
        h.env.DB,
        `INSERT INTO workflow_runs (instance_id, kind, org_id, status, started_at) VALUES (?, 'bulk_reissue', ?, 'complete', 1)`,
        [`wf-${tag}`, org],
      );
    const ids = async (headers: Record<string, string>) =>
      (
        (await (await h.call('/api/v1/status/workflows', { method: 'GET', headers })).json()) as {
          items: { instanceId: string }[];
        }
      ).items.map((i) => i.instanceId);
    expect(await ids(k)).toEqual(['wf-o']);
    const admin = (
      await makeSession(f(), { userId: (await makeUser(f())).id, roles: ['admin', 'user'] })
    ).headers;
    expect(await ids(admin)).toEqual(expect.arrayContaining(['wf-p', 'wf-o']));
  });

  it.each([
    ['event pass start', (o: string) => `${P}/orgs/${o}/billing/event-passes/ep1/start`],
    ['managed Google issuer', (o: string) => `${P}/orgs/${o}/wallet-accounts/google/managed`],
  ])('answers %s on a personal org as on an unknown org', async (_n, url) => {
    const k = await key(['platform:billing', 'platform:billing.money', 'platform:wallet']);
    const post = (org: string) =>
      h.call(url(org), {
        method: 'POST',
        headers: { ...k, 'idempotency-key': 'probe-1' },
        json: { mode: 'live' },
      });
    const a = await post(await personalOrg());
    const b = await post('no-such-org');
    expect(a.status).toBe(404);
    expect(b.status).toBe(a.status);
    expect(strip((await a.json()) as Record<string, unknown>)).toEqual(
      strip((await b.json()) as Record<string, unknown>),
    );
  });

  it('hides the identities of a personal org from a key', async () => {
    const k = await key(['platform:identities']);
    const personal = await personalOrg();
    await run(
      h.env.DB,
      `INSERT INTO signing_identities (id, org_id, label, pass_type_identifier, team_identifier, source, env_prefix, created_at)
       VALUES ('id-p', ?, 'P', 'pass.example.p', 'TEAMP00001', 'env', 'IDP', 1)`,
      [personal],
    );
    const get = (url: string, headers: Record<string, string>) =>
      h.call(`/api/v1/identities${url}`, { method: 'GET', headers });
    const a = await get('/id-p', k);
    const b = await get('/no-such-id', k);
    expect(a.status).toBe(404);
    expect(strip((await a.json()) as Record<string, unknown>)).toEqual(
      strip((await b.json()) as Record<string, unknown>),
    );
    const ids = async (headers: Record<string, string>) =>
      ((await (await get('?limit=100', headers)).json()) as { items: { id: string }[] }).items.map(
        (i) => i.id,
      );
    expect(await ids(k)).not.toContain('id-p');
    const admin = (
      await makeSession(f(), { userId: (await makeUser(f())).id, roles: ['admin', 'user'] })
    ).headers;
    expect(await ids(admin)).toContain('id-p');
    const post = await h.call('/api/v1/identities', {
      method: 'POST',
      headers: k,
      json: { orgId: personal, label: 'x', certificatePem: 'x', privateKeyPem: 'x' },
    });
    expect(post.status).toBe(404);
  });

  it('shows a key no status row of a personal org, with the same counts', async () => {
    const personal = await personalOrg();
    const { id: ordinary } = await makeOrg(f());
    for (const [id, org, name] of [
      ['conn-p', personal, 'Personal sync'],
      ['conn-o', ordinary, 'Ordinary sync'],
    ])
      await run(
        h.env.DB,
        `INSERT INTO connections (id, org_id, connector_type, name, enabled, health, created_at, updated_at)
         VALUES (?, ?, 'x', ?, 1, 'failing', 1, 1)`,
        [id, org, name],
      );
    const admin = (
      await makeSession(f(), { userId: (await makeUser(f())).id, roles: ['admin', 'user'] })
    ).headers;
    const read = async (headers: Record<string, string>) =>
      (await (await h.call('/api/v1/status', { method: 'GET', headers })).text()) as string;
    const asPerson = await read(admin);
    const asKey = await read(await key(['platform:status']));
    expect(asPerson).toContain(personal);
    expect(asPerson).toContain('Personal sync');
    expect(asKey).not.toContain(personal);
    expect(asKey).not.toContain('Personal sync');
    expect(asKey).toContain('Ordinary sync');
    const summary = (body: string) =>
      (JSON.parse(body) as { components: { id: string; data?: unknown }[] }).components.find(
        (c) => c.id === 'connections',
      )?.data;
    expect(summary(asKey)).toEqual(summary(asPerson));
    for (const body of [asPerson, asKey]) expect(body).not.toMatch(/"personal"|keyView/);
  });
});
