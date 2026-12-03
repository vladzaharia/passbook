import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetDeps, setDeps } from '../../src/worker/modules/connections/deps.ts';
import { putVoidHold } from '../../src/worker/modules/connections/repo-void-hold.ts';
import { publicResolver } from '../../src/worker/modules/connections/test-kit.ts';
import { first, run } from '../../src/worker/platform/db.ts';
import { makeSession } from '../helpers/index.ts';
import { mockOAuth } from '../helpers/mock-oauth.ts';
import { world } from './connections-world.ts';
import { fence } from './guide-api.ts';

/** The refusals and edge answers the connector guides name, which the main run does not reach. */
afterEach(() => {
  vi.restoreAllMocks();
  resetDeps();
});

async function person(w: Awaited<ReturnType<typeof world>>, stale = false) {
  const base = await w.k.member(w.world.orgId, ['org_admin']);
  // A session whose sign-in is hours old: `auth_time` cannot be changed afterwards.
  const member = stale
    ? {
        ...base,
        headers: (
          await makeSession(w.k.f, {
            userId: base.userId,
            roles: ['user'],
            authTime: w.k.clock.now() - 3 * 3_600_000,
          })
        ).headers,
      }
    : base;
  const send = (method: string, path: string, body?: unknown) =>
    w.world.fetch(`https://passbook.mobile/api/v1${path}`, {
      method,
      headers: {
        ...member.headers,
        'content-type': 'application/json',
        'idempotency-key': crypto.randomUUID(),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  return { member, send };
}

const insertOp = (w: Awaited<ReturnType<typeof world>>, state: 'dead' | 'done') => {
  const id = w.k.f.ids.id();
  const now = w.k.clock.now();
  return run(
    w.k.env.DB,
    `INSERT INTO connection_ops (id, org_id, connection_id, op_key, event_seq, object, kind, state,
       attempts, last_error_code, created_at, updated_at)
     VALUES (?, ?, ?, ?, 1, 'booking', 'update', ?, 5, 'UPSTREAM_5XX', ?, ?)`,
    [id, w.world.orgId, w.connectionId, `k-${id}`, state, now, now],
  ).then(() => id);
};

describe('two-way sync edges', () => {
  it('lists a dead operation, retries it once and refuses a finished one', async () => {
    const w = await world();
    const dead = await insertOp(w, 'dead');
    const done = await insertOp(w, 'done');
    const listed = await w.call('GET', `/connections/${w.connectionId}/ops?status=dead`);
    expect(listed.json.items.map((o: { id: string }) => o.id)).toEqual([dead]);
    expect(listed.json.items[0].lastErrorCode).toBe('UPSTREAM_5XX');

    const retried = await w.call('POST', `/connections/${w.connectionId}/ops/${dead}/retry`);
    expect(retried.status, retried.text).toBe(200);
    expect(
      (await w.call('GET', `/connections/${w.connectionId}/ops?status=dead`)).json.items,
    ).toEqual([]);
    const finished = await w.call('POST', `/connections/${w.connectionId}/ops/${done}/retry`);
    expect([finished.status, finished.json.code]).toEqual([409, 'CONNECTION_OP_DONE']);
  });

  it('takes the guide mapping with a both field and refuses one without a master', async () => {
    const w = await world();
    const mapping = {
      tier: { from: '/Plan', direction: 'both', master: 'platform' },
      validUntil: { from: '/Valid until' },
    };
    const made = await w.call('POST', '/connections', {
      orgId: w.world.orgId,
      connectorType: 'demo',
      name: 'Northwind mapped',
      config: { count: 3 },
      mode: 'poll',
      mapping,
    });
    expect(made.status, made.text).toBe(201);
    const row = await first<{ mapping: string }>(
      w.k.env.DB,
      'SELECT mapping FROM connections WHERE id = ?',
      [made.json.id],
    );
    expect(JSON.parse(row?.mapping ?? '{}').tier).toMatchObject({
      direction: 'both',
      master: 'platform',
    });
    const bad = await w.call('POST', '/connections', {
      orgId: w.world.orgId,
      connectorType: 'demo',
      name: 'Northwind bad',
      config: { count: 3 },
      mode: 'poll',
      mapping: { tier: { from: '/Plan', direction: 'both' } },
    });
    expect([bad.status, bad.json.code]).toEqual([422, 'VALIDATION']);
  });

  it('settles a locked field with the keep the guide gives', async () => {
    const w = await world();
    const pass = await w.livePass();
    const cid = w.k.f.ids.id();
    await run(
      w.k.env.DB,
      `INSERT INTO connection_conflicts (id, org_id, connection_id, pass_id, object, field, platform_value,
         external_value, winner, rule, state, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'booking', 'tier', '"Gold"', '"Silver"', 'platform', 'lock', 'open', ?, ?)`,
      [cid, w.world.orgId, w.connectionId, pass.id, w.k.clock.now(), w.k.clock.now()],
    );
    const open = await w.call('GET', `/connections/${w.connectionId}/conflicts?status=open`);
    expect(open.json.items[0].rule).toBe('lock');
    const url = `/connections/${w.connectionId}/conflicts/${cid}/resolve`;
    const body = fence('two-way-sync', 'connections.postConnectionsByIdConflictsByCidResolve');
    expect((await w.call('POST', url, { keep: 'external' })).json).toMatchObject({
      state: 'resolved',
      kept: 'external',
    });
    expect((await w.call('POST', url, body)).json.code).toBe('CONNECTION_CONFLICT_RESOLVED');
  });

  it('lets a key discard a void hold, and asks a person for a recent sign-in to confirm', async () => {
    const w = await world();
    const hold = () =>
      putVoidHold(w.k.env.DB, w.world.orgId, w.connectionId, {
        now: w.k.clock.now(),
        planned: 9,
        live: 10,
      });
    const path = `/connections/${w.connectionId}/void-hold`;
    await hold();
    const byKey = await w.call('POST', path, { action: 'confirm' });
    expect([byKey.status, byKey.json.code]).toEqual([403, 'FORBIDDEN']);
    const discarded = await w.call('POST', path, { action: 'discard' });
    expect([discarded.status, discarded.json]).toEqual([200, { ok: true }]);
    const none = await w.call('POST', path, { action: 'discard' });
    expect([none.status, none.json.code]).toEqual([404, 'VOID_HOLD_NOT_FOUND']);

    await hold();
    const stale = await (await person(w, true)).send('POST', path, { action: 'confirm' });
    expect([stale.status, ((await stale.json()) as { code: string }).code]).toEqual([
      403,
      'STEP_UP_REQUIRED',
    ]);
    const fresh = await (await person(w)).send('POST', path, { action: 'confirm' });
    expect(fresh.status).toBe(200);
  });

  it('refuses outbound on a connector that sends nothing upstream', async () => {
    const w = await world();
    const csv = await w.call('POST', '/connections', {
      orgId: w.world.orgId,
      connectorType: 'csv-url',
      name: 'Northwind sheet',
      config: { url: 'https://sheets.northwind.example/a.csv', idColumn: 'id' },
      mode: 'poll',
    });
    if (csv.status !== 201) return;
    const on = await w.call('PUT', `/connections/${csv.json.id}/outbound`, { enabled: true });
    expect([on.status, on.json.code]).toEqual([422, 'VALIDATION']);
  });
});

describe('connect with OAuth edges', () => {
  async function started(w: Awaited<ReturnType<typeof world>>) {
    const p = await person(w);
    const res = await p.send(
      'POST',
      `/connections/${w.connectionId}/oauth/start`,
      fence('connect-with-oauth', 'connections.postConnectionsByIdOauthStart'),
    );
    expect(res.status, await res.clone().text()).toBe(200);
    const { url } = (await res.json()) as { url: string };
    const state = new URL(url).searchParams.get('state');
    const callback = (query: string) =>
      w.world.fetch(`https://passbook.mobile/hooks/oauth/demo/callback?${query}`, {
        headers: p.member.headers,
        redirect: 'manual',
      });
    return { state, callback, p };
  }

  const setup = async () => {
    const w = await world();
    const vendor = mockOAuth();
    setDeps({ resolver: publicResolver, sleep: async () => {}, fetchImpl: vendor.fetchImpl });
    return { w, vendor };
  };

  it('redirects with refused when the vendor says access_denied, failed for any other error', async () => {
    const { w } = await setup();
    const a = await started(w);
    const refused = await a.callback(`state=${a.state}&error=access_denied`);
    expect(refused.headers.get('location')).toContain('?oauth=refused');
    const b = await started(w);
    const failed = await b.callback(`state=${b.state}&error=server_error`);
    expect(failed.headers.get('location')).toContain('?oauth=failed');
  });

  it('redirects with expired for an old state and for an invalid_grant code', async () => {
    const { w, vendor } = await setup();
    const old = await started(w);
    w.k.clock.advance(11 * 60_000);
    const lapsed = await old.callback(`state=${old.state}&code=c`);
    expect(lapsed.headers.get('location')).toContain('?oauth=expired');

    const spent = await started(w);
    vendor.failToken = { status: 400, error: 'invalid_grant' };
    const grant = await spent.callback(`state=${spent.state}&code=c`);
    expect(grant.headers.get('location')).toContain('?oauth=expired');
  });

  it('answers a bare 404 for an unknown state, a replayed one and no session', async () => {
    const { w } = await setup();
    const a = await started(w);
    const unknown = await a.callback('state=not-a-known-state-0000&code=c');
    expect([unknown.status, unknown.headers.get('location')]).toEqual([404, null]);
    expect((await a.callback(`state=${a.state}&code=c`)).headers.get('location')).toContain(
      '?oauth=connected',
    );
    expect((await a.callback(`state=${a.state}&code=c`)).status).toBe(404);
    const anonymous = await w.world.fetch(
      `https://passbook.mobile/hooks/oauth/demo/callback?state=${a.state}&code=c`,
      { redirect: 'manual' },
    );
    expect(anonymous.status).toBe(404);
  });

  it('asks for a recent sign-in to start, and lets a key revoke', async () => {
    const { w } = await setup();
    const stale = await person(w, true);
    const start = await stale.send(
      'POST',
      `/connections/${w.connectionId}/oauth/start`,
      fence('connect-with-oauth', 'connections.postConnectionsByIdOauthStart'),
    );
    expect([start.status, ((await start.json()) as { code: string }).code]).toEqual([
      403,
      'STEP_UP_REQUIRED',
    ]);
    const a = await started(w);
    await a.callback(`state=${a.state}&code=c`);
    const revoked = await w.call('POST', `/connections/${w.connectionId}/oauth/revoke`);
    expect([revoked.status, revoked.json]).toEqual([200, { revoked: true }]);
  });
});
