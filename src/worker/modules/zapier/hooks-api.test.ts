import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { fakeRateLimiter } from '../../../../test/helpers/fakes.ts';
import { setLimit } from '../../../../test/helpers/limits.ts';
import { run } from '../../platform/db.ts';
import { auditOf, BASE, GOOD, rowCount } from '../webhooks/api-test-fixtures.ts';
import { deliverNow, deliveryOf } from '../webhooks/deliver-test-fixtures.ts';
import {
  connection,
  HOOKS,
  hookRow,
  hookUrl,
  mintKey,
  setupWorld,
  subscribe,
  type World,
} from './hooks-test-fixtures.ts';

let w: World;
let admin: Record<string, string>;
let key: Record<string, string>;
let connectionId: string;

beforeAll(async () => {
  w = await setupWorld();
});
afterAll(() => w.net.restore());
beforeEach(async () => {
  await run(w.api.rig.db, 'DELETE FROM webhook_endpoints');
  w.net.calls.length = 0;
  w.net.respond = () => new Response('ok', { status: 200 });
  admin = await w.api.member(['org_admin']);
  connectionId = await connection(w.api, w.orgId);
  key = (await mintKey(w.api, connectionId, admin)).headers;
});

describe('the hooks API', () => {
  it('subscribes, delivers the event to the hook host, and unsubscribes', async () => {
    const res = await subscribe(w.api, key, 1);
    expect(res.status).toBe(201);
    expect(res.json).toMatchObject({ event: 'pass.issued' });
    expect(res.text).not.toContain('hooks.zapier.com');
    const row = await hookRow(w.api.rig.db, res.json.id);
    expect(row).toMatchObject({
      status: 'active',
      mode: 'live',
      owner_connection_id: connectionId,
    });

    const pass = await w.api.rig.kit.pass();
    await deliverNow(w.api.rig, res.json.id);
    expect(w.net.calls).toHaveLength(1);
    expect(w.net.calls[0]?.url).toBe(hookUrl(1));
    expect(JSON.parse(w.net.calls[0]?.body ?? '{}')).toMatchObject({
      type: 'pass.issued',
      orgId: w.orgId,
      pass: { id: pass.id },
    });
    expect(await deliveryOf(w.api.rig.db, res.json.id)).toMatchObject({ state: 'delivered' });

    const gone = await w.api.call('DELETE', `${HOOKS}/${res.json.id}`, undefined, key);
    expect(gone.status).toBe(204);
    expect(await hookRow(w.api.rig.db, res.json.id)).toBeNull();
    expect(
      (await auditOf(w.api.rig.db, 'webhook.endpoint.delete')).filter(
        (a) => a.target_id === res.json.id,
      ),
    ).toHaveLength(1);
  });

  it('takes no endpoint slot: ten hooks beside two endpoints on a two-endpoint plan', async () => {
    await setLimit(w.api.rig.db, w.orgId, 'webhooks.endpoints', 2);
    for (const n of [1, 2])
      expect(
        (
          await w.api.call(
            'POST',
            BASE,
            { orgId: w.orgId, ...GOOD, url: `https://hooks.example.com/${n}` },
            admin,
          )
        ).status,
      ).toBe(201);
    const third = await w.api.call(
      'POST',
      BASE,
      { orgId: w.orgId, ...GOOD, url: 'https://hooks.example.com/3' },
      admin,
    );
    expect(third.status).toBe(403);
    for (let n = 1; n <= 10; n++) expect((await subscribe(w.api, key, n)).status).toBe(201);
    expect(
      await rowCount(w.api.rig.db, 'webhook_endpoints', 'owner_connection_id = ?', [connectionId]),
    ).toBe(10);
  });

  it('refuses a host that is not a Zapier hook host, and writes nothing', async () => {
    for (const hookUrl of [
      'https://hooks.example.com/x',
      'https://hooks.zapier.com.evil.example.com/x',
      'https://evil.example.com/hooks.zapier.com',
    ]) {
      const res = await w.api.call('POST', HOOKS, { hookUrl, event: 'pass.issued' }, key);
      await expectProblem(res, 422, 'ZAPIER_HOOK_HOST');
    }
    expect(await rowCount(w.api.rig.db, 'webhook_endpoints')).toBe(0);
  });

  it('refuses a port, userinfo, a trailing dot and an IDN look-alike; accepts upper case', async () => {
    const refused = [
      'https://hooks.zapier.com:8443/x',
      'https://user:pass@hooks.zapier.com/x',
      'https://hooks.zapier.com./x',
      'https://h\u043eoks.zapier.com/x',
      'http://hooks.zapier.com/x',
    ];
    for (const hookUrl of refused) {
      const res = await w.api.call('POST', HOOKS, { hookUrl, event: 'pass.issued' }, key);
      expect({ hookUrl, status: res.status }).toEqual({ hookUrl, status: 422 });
    }
    expect(await rowCount(w.api.rig.db, 'webhook_endpoints')).toBe(0);
    const upper = await w.api.call(
      'POST',
      HOOKS,
      { hookUrl: 'https://HOOKS.ZAPIER.COM/hooks/standard/4242/up/', event: 'pass.issued' },
      key,
    );
    expect(upper.status).toBe(201);
  });

  it('limits subscribe and unsubscribe per connection after authorization, with RATE_LIMITED', async () => {
    const limiter = fakeRateLimiter({ limit: 2 });
    Object.assign(w.api.rig.kit.env, { RL_API_KEY_T60: limiter });
    try {
      const id = (await subscribe(w.api, key, 1)).json.id as string;
      expect((await subscribe(w.api, key, 2)).status).toBe(201);
      await expectProblem(await subscribe(w.api, key, 3), 429, 'RATE_LIMITED');
      await expectProblem(
        await w.api.call('DELETE', `${HOOKS}/${id}`, undefined, key),
        429,
        'RATE_LIMITED',
      );
      expect(await hookRow(w.api.rig.db, id)).toMatchObject({ status: 'active' });
      // The budget is per connection, and a refused caller is not counted: an unbound key never reaches it.
      const unbound = await w.api.key({ scopes: ['zapier:hooks'] });
      expect((await w.api.call('GET', '/api/v1/zapier/me', undefined, unbound)).status).toBe(403);
      expect([...limiter.counts.keys()].filter((k) => k.startsWith('zapier-hooks:'))).toEqual([
        `zapier-hooks:${connectionId}`,
      ]);
    } finally {
      Object.assign(w.api.rig.kit.env, { RL_API_KEY_T60: fakeRateLimiter({ limit: 100_000 }) });
    }
  });

  it("answers 204 for another org's hook, another connection's hook and an unknown id, and keeps the row", async () => {
    const mine = (await subscribe(w.api, key, 1)).json.id as string;
    const audited = (await auditOf(w.api.rig.db, 'webhook.endpoint.delete')).length;
    const otherOrg = await w.api.otherOrg();
    const otherAdmin = await w.api.member(['org_admin'], { orgId: otherOrg });
    const foreignKey = (await mintKey(w.api, await connection(w.api, otherOrg), otherAdmin))
      .headers;
    const sibling = (await mintKey(w.api, await connection(w.api, w.orgId), admin)).headers;
    for (const headers of [foreignKey, sibling]) {
      expect((await w.api.call('DELETE', `${HOOKS}/${mine}`, undefined, headers)).status).toBe(204);
      expect(await hookRow(w.api.rig.db, mine)).toMatchObject({ status: 'active' });
    }
    expect((await w.api.call('DELETE', `${HOOKS}/nope`, undefined, key)).status).toBe(204);
    expect(await auditOf(w.api.rig.db, 'webhook.endpoint.delete')).toHaveLength(audited);
  });

  it('serves a redacted sample envelope of the event', async () => {
    const res = await w.api.call('GET', '/api/v1/zapier/samples/pass.issued', undefined, key);
    expect(res.status).toBe(200);
    expect(res.json).toHaveLength(1);
    expect(res.json[0]).toMatchObject({ type: 'pass.issued', orgId: w.orgId, mode: 'live' });
    expect(res.text).not.toMatch(/@|https?:\/\/|token/i);
  });

  it('maps the connection cap to 409 ZAPIER_HOOK_LIMIT', async () => {
    const now = w.api.rig.kit.clock.now();
    for (let n = 0; n < 100; n++)
      await run(
        w.api.rig.db,
        `INSERT INTO webhook_endpoints (id, org_id, mode, url, event_types, api_version, created_at, updated_at, owner_connection_id)
         VALUES (?, ?, 'live', ?, '["pass.issued"]', '2026-01-01', ?, ?, ?)`,
        [`cap-${n}`, w.orgId, hookUrl(n), now, now, connectionId],
      );
    const res = await subscribe(w.api, key, 500);
    expect(res.status).toBe(409);
    expect(res.json.code).toBe('ZAPIER_HOOK_LIMIT');
  });

  it('refuses a session, another scope and an unbound key', async () => {
    const unbound = await w.api.key({ scopes: ['zapier:hooks'] });
    const other = await w.api.key({ scopes: ['webhooks:manage'] });
    for (const headers of [admin, other])
      expect((await w.api.call('GET', '/api/v1/zapier/me', undefined, headers)).status).toBe(403);
    const res = await w.api.call('GET', '/api/v1/zapier/me', undefined, unbound);
    expect(res.status).toBe(403);
    expect(res.json.code).toBe('ZAPIER_KEY_UNBOUND');
    const me = await w.api.call('GET', '/api/v1/zapier/me', undefined, key);
    expect(me.json).toMatchObject({
      orgId: w.orgId,
      orgName: 'Northwind Climbing',
      connectionId,
      mode: 'live',
    });
  });
});
