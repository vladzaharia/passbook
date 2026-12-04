import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeOrg, makeSession } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { ConnectorError } from '../../connectors/types.ts';
import { denyAllStores } from '../../platform/auth.ts';
import { all, first, run } from '../../platform/db.ts';
import { createApiKeyStore } from '../api-keys/service.ts';
import { createSessionStore } from '../auth/sessions.ts';
import { runFeeds } from './feed.ts';
import { runOps } from './ops.ts';
import {
  addEvent,
  advance,
  installWriter,
  outboundConnection,
  resetOps,
} from './ops-test-fixtures.ts';
import { addMembership, createDemo, type Kit, makeKit } from './test-kit.ts';

let kit: Kit;
let app: ReturnType<typeof createApp>;
let headers: Record<string, string>;
let upstream: ReturnType<typeof installWriter>;

beforeEach(async () => {
  kit = await makeKit();
  await resetOps(kit);
  upstream = installWriter();
  headers = (await makeSession(kit, { userId: kit.actor.id, roles: ['admin', 'user'] })).headers;
  await addMembership(kit, kit.actor.id, ['org_admin']);
  app = createApp({
    stores: {
      ...denyAllStores,
      sessions: createSessionStore(kit.env, kit.clock),
      apiKeys: createApiKeyStore(kit.env, kit.clock),
    },
    clock: kit.clock,
  });
});

const call = (method: string, path: string, body?: unknown, h = headers) =>
  app.request(
    `/api/v1${path}`,
    {
      method,
      headers: { ...h, ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    },
    kit.env,
  );
type Op = { id: string; state: string; attempts: number; lastErrorCode: string | null };
const list = async (id: string, q = '') =>
  (await (await call('GET', `/connections/${id}/ops${q}`)).json()) as {
    items: Op[];
    nextCursor: string | null;
  };

/** Drives one op to the ninth failed attempt on the retry schedule. */
async function killOp(passId: string) {
  await addEvent(kit, passId, 'pass.updated', 1);
  upstream.failure = new ConnectorError('UPSTREAM');
  await runFeeds(kit.sctx);
  for (let i = 0; i < 9; i++) {
    await runOps(kit.sctx);
    advance(kit, 27 * 3_600_000);
  }
  upstream.failure = null;
  headers = (await makeSession(kit, { userId: kit.actor.id, roles: ['admin', 'user'] })).headers;
}

describe('ops api', () => {
  it('dead-letters on the ninth attempt, lists by status and pages by keyset', async () => {
    const { id, passIds } = await outboundConnection(kit);
    await killOp(passIds[0] as string);
    expect(upstream.writes).toHaveLength(9);
    const dead = await list(id, '?status=dead');
    expect(dead.items).toMatchObject([{ state: 'dead', attempts: 9, lastErrorCode: 'UPSTREAM' }]);
    expect((await list(id, '?status=pending')).items).toHaveLength(0);
    for (let v = 2; v < 5; v++) await addEvent(kit, passIds[0] as string, 'pass.updated', v);
    await runFeeds(kit.sctx);
    const first2 = await list(id, '?limit=2');
    expect(first2.items).toHaveLength(2);
    expect(first2.nextCursor).not.toBeNull();
    const rest = await list(
      id,
      `?limit=2&cursor=${encodeURIComponent(first2.nextCursor as string)}`,
    );
    expect(rest.items.map((o) => o.id)).not.toContain(first2.items[0]?.id);
    expect(first2.items.length + rest.items.length).toBe(4);
    expect((await call('GET', `/connections/${id}/ops?cursor=junk`)).status).toBe(422);
  });

  it('retries a dead op once: replay changes nothing and the lane sends it once', async () => {
    const { id, passIds } = await outboundConnection(kit);
    await killOp(passIds[0] as string);
    const opId = (await list(id, '?status=dead')).items[0]?.id as string;
    const sent = upstream.writes.length;
    const a = await call('POST', `/connections/${id}/ops/${opId}/retry`);
    const b = await call('POST', `/connections/${id}/ops/${opId}/retry`);
    expect(a.status).toBe(200);
    expect(await a.json()).toMatchObject({ state: 'pending', attempts: 0 });
    expect(b.status).toBe(200);
    await runOps(kit.sctx);
    await runOps(kit.sctx);
    expect(upstream.writes.length - sent).toBe(1);
    expect((await list(id, '?status=done')).items).toHaveLength(1);
    expect((await call('POST', `/connections/${id}/ops/${opId}/retry`)).status).toBe(409);
    const audits = await first<{ n: number }>(
      kit.env.DB,
      "SELECT COUNT(*) AS n FROM audit_log WHERE action = 'connection.op_retry'",
    );
    expect(audits?.n).toBe(1);
  });

  it('404s across tenants and for an unknown op', async () => {
    const { id, passIds } = await outboundConnection(kit);
    await killOp(passIds[0] as string);
    const opId = (await list(id, '?status=dead')).items[0]?.id as string;
    const other = await makeOrg(kit);
    const foreign = (await createDemo(kit, { orgId: other.id } as never)).id;
    expect((await call('GET', `/connections/${foreign}/ops`)).status).toBe(404);
    expect((await call('POST', `/connections/${foreign}/ops/${opId}/retry`)).status).toBe(404);
    expect((await call('PUT', `/connections/${foreign}/outbound`, { enabled: true })).status).toBe(
      404,
    );
    expect((await call('POST', `/connections/${id}/ops/nope/retry`)).status).toBe(404);
    // an op id of another connection of the same org is not reachable through this one
    const sibling = (await createDemo(kit)).id;
    expect((await call('POST', `/connections/${sibling}/ops/${opId}/retry`)).status).toBe(404);
  });

  it('turns outbound on and off and reports the backlog', async () => {
    const { id, passIds } = await outboundConnection(kit);
    await killOp(passIds[0] as string);
    const off = await call('PUT', `/connections/${id}/outbound`, { enabled: false });
    expect(await off.json()).toEqual({ enabled: false, deleteOnVoid: true, pending: 0, dead: 1 });
    const row = await first<{ enabled: number }>(
      kit.env.DB,
      'SELECT enabled FROM connection_outbound WHERE connection_id = ?',
      [id],
    );
    expect(row?.enabled).toBe(0);
    const on = await call('PUT', `/connections/${id}/outbound`, { enabled: true });
    expect(await on.json()).toMatchObject({ enabled: true });
  });

  it('reads outbound back with the backlog, and 404s across tenants', async () => {
    const { id, passIds } = await outboundConnection(kit);
    await killOp(passIds[0] as string);
    const got = await call('GET', `/connections/${id}/outbound`);
    expect(got.status).toBe(200);
    expect(await got.json()).toEqual({ enabled: true, deleteOnVoid: true, pending: 0, dead: 1 });
    await call('PUT', `/connections/${id}/outbound`, { enabled: false });
    expect(await (await call('GET', `/connections/${id}/outbound`)).json()).toMatchObject({
      enabled: false,
    });
    const other = await makeOrg(kit);
    const foreign = (await createDemo(kit, { orgId: other.id } as never)).id;
    expect((await call('GET', `/connections/${foreign}/outbound`)).status).toBe(404);
  });
});

describe('sync rules over HTTP', () => {
  const body = (extra: object) => ({
    orgId: kit.org.id,
    connectorType: 'demo',
    name: 'Demo',
    config: { count: 3 },
    mode: 'poll',
    ...extra,
  });

  it('creates with outbound and delete-on-void and echoes them', async () => {
    const res = await call('POST', '/connections', body({ outbound: true, deleteOnVoid: true }));
    expect(res.status).toBe(201);
    const made = (await res.json()) as { id: string; outbound: unknown };
    expect(made.outbound).toEqual({ enabled: true, deleteOnVoid: true });
    const row = await first<{ enabled: number; delete_on_void: number }>(
      kit.env.DB,
      'SELECT enabled, delete_on_void FROM connection_outbound WHERE connection_id = ?',
      [made.id],
    );
    expect(row).toEqual({ enabled: 1, delete_on_void: 1 });
  });

  it('refuses outbound or delete-on-void on a connector that cannot', async () => {
    vi.restoreAllMocks();
    for (const extra of [{ outbound: true }, { deleteOnVoid: true }]) {
      const res = await call('POST', '/connections', body(extra));
      expect(res.status).toBe(422);
    }
    expect(
      await all(kit.env.DB, 'SELECT id FROM connections WHERE org_id = ?', [kit.org.id]),
    ).toEqual([]);
  });

  it('leaves no connection behind when the outbound row cannot be written', async () => {
    await run(
      kit.env.DB,
      "CREATE TRIGGER no_outbound BEFORE INSERT ON connection_outbound BEGIN SELECT RAISE(ABORT, 'outbound refused'); END",
    );
    const res = await call('POST', '/connections', body({ outbound: true }));
    expect(res.status).toBeGreaterThanOrEqual(500);
    expect(
      await all(kit.env.DB, 'SELECT id FROM connections WHERE org_id = ?', [kit.org.id]),
    ).toEqual([]);
    await run(kit.env.DB, 'DROP TRIGGER no_outbound');
  });

  it('sets delete-on-void with PUT /outbound and keeps it when left out', async () => {
    const { id } = await outboundConnection(kit);
    const on = await call('PUT', `/connections/${id}/outbound`, {
      enabled: true,
      deleteOnVoid: false,
    });
    expect(await on.json()).toMatchObject({ enabled: true, deleteOnVoid: false });
    const kept = await call('PUT', `/connections/${id}/outbound`, { enabled: true });
    expect(await kept.json()).toMatchObject({ deleteOnVoid: false });
    const set = await call('PUT', `/connections/${id}/outbound`, {
      enabled: true,
      deleteOnVoid: true,
    });
    expect(await set.json()).toMatchObject({ deleteOnVoid: true });
  });
});
