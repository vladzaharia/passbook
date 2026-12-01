import { beforeEach, describe, expect, it } from 'vitest';
import { makeSession } from '../../../../test/helpers/index.ts';
import type { Json } from '../../../shared/contracts/common.ts';
import { createApp } from '../../app.ts';
import { denyAllStores } from '../../platform/auth.ts';
import { all, first, run } from '../../platform/db.ts';
import { createApiKeyStore } from '../api-keys/service.ts';
import { createSessionStore } from '../auth/sessions.ts';
import { guardInbound } from './conflicts.ts';
import { hashFields } from './conflicts-rules.ts';
import { runFeeds } from './feed.ts';
import { runOps } from './ops.ts';
import { addEvent, installWriter, outboundConnection, resetOps } from './ops-test-fixtures.ts';
import { getConnection } from './repo.ts';
import { getPassByRef } from './repo-passes.ts';
import { addMembership, type Kit, makeKit } from './test-kit.ts';

let kit: Kit;
let connId: string;
let passId: string;

async function setup(direction: 'in' | 'both', master?: 'platform' | 'external') {
  kit = await makeKit();
  await resetOps(kit);
  await run(kit.env.DB, 'DELETE FROM connection_conflicts');
  await run(kit.env.DB, 'DELETE FROM connection_field_locks');
  installWriter();
  const made = await outboundConnection(kit);
  connId = made.id;
  passId = made.passIds[0] as string;
  const mapping = { name: { from: '/name', direction, ...(master ? { master } : {}) } };
  await run(kit.env.DB, 'UPDATE connections SET mapping = ? WHERE id = ?', [
    JSON.stringify(mapping),
    connId,
  ]);
  await run(kit.env.DB, 'UPDATE passes SET personalization = ? WHERE id = ?', [
    JSON.stringify({ name: 'Local' }),
    passId,
  ]);
}

async function inbound(value: string) {
  const conn = (await getConnection(kit.env.DB, connId))!;
  const pass = (await getPassByRef(kit.env.DB, kit.org.id, connId, 'ref-0'))!;
  return guardInbound(kit.sctx, conn, 'ref-0', pass, { name: value } as never);
}
const push = async (fields: Record<string, Json>) =>
  run(kit.env.DB, 'UPDATE connection_links SET last_pushed_hash = ? WHERE connection_id = ?', [
    await hashFields(fields),
    connId,
  ]);
const conflicts = () =>
  all<{ id: string; field: string; winner: string; rule: string; state: string }>(
    kit.env.DB,
    'SELECT id, field, winner, rule, state FROM connection_conflicts',
  );
const feedTypes = async () =>
  (await all<{ type: string }>(kit.env.DB, 'SELECT type FROM event_feed')).map((r) => r.type);

describe('conflict rules', () => {
  it('lets the master win and files the loser', async () => {
    await setup('both', 'platform');
    await push({ name: 'Pushed' });
    expect(await inbound('Remote')).toEqual({});
    expect(await conflicts()).toMatchObject([
      { field: 'name', winner: 'platform', rule: 'master' },
    ]);
    expect(await feedTypes()).toEqual(['connection.conflict']);
    // The same conflict seen again refreshes the row and raises nothing.
    await inbound('Remote2');
    expect(await conflicts()).toHaveLength(1);
    expect(await feedTypes()).toEqual(['connection.conflict']);
  });

  it('applies the external side when it is the master and still files the conflict', async () => {
    await setup('both', 'external');
    await push({ name: 'Pushed' });
    expect(await inbound('Remote')).toEqual({ name: 'Remote' });
    expect(await conflicts()).toMatchObject([{ winner: 'external', rule: 'master' }]);
  });

  it('applies an inbound change when the platform side did not change since the push', async () => {
    await setup('both', 'platform');
    await push({ name: 'Local' });
    expect(await inbound('Remote')).toEqual({ name: 'Remote' });
    expect(await conflicts()).toHaveLength(0);
  });

  it('skips the echo of our own push', async () => {
    await setup('both', 'external');
    await push({ name: 'Pushed' });
    expect(await inbound('Pushed')).toEqual({});
    expect(await conflicts()).toHaveLength(0);
  });

  it('keeps a manually locked field against inbound', async () => {
    await setup('in');
    await run(
      kit.env.DB,
      'INSERT INTO connection_field_locks (org_id, connection_id, pass_id, field, created_at) VALUES (?, ?, ?, ?, 1)',
      [kit.org.id, connId, passId, 'name'],
    );
    expect(await inbound('Remote')).toEqual({});
    expect(await conflicts()).toMatchObject([{ winner: 'platform', rule: 'lock' }]);
  });

  it('reads a v1 mapping entry as inbound only', async () => {
    await setup('in');
    expect(await inbound('Remote')).toEqual({ name: 'Remote' });
  });
});

describe('conflict loop guard', () => {
  it('never turns a connection event into an outbound op', async () => {
    await setup('both', 'platform');
    await push({ name: 'Pushed' });
    await inbound('Remote');
    await runFeeds(kit.sctx);
    expect(await first(kit.env.DB, 'SELECT id FROM connection_ops')).toBeNull();
  });
});

describe('echo bookkeeping', () => {
  it('stores the digest of a successful push on the link', async () => {
    await setup('both', 'external');
    await addEvent(kit, passId, 'pass.updated', 1);
    await runFeeds(kit.sctx);
    await runOps(kit.sctx);
    const link = await first<{ last_pushed_hash: string | null }>(
      kit.env.DB,
      'SELECT last_pushed_hash FROM connection_links WHERE connection_id = ?',
      [connId],
    );
    expect(link?.last_pushed_hash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('conflict routes', () => {
  let app: ReturnType<typeof createApp>;
  let headers: Record<string, string>;
  beforeEach(async () => {
    await setup('both', 'platform');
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
    await push({ name: 'Pushed' });
    await inbound('Remote');
  });
  const call = (method: string, path: string, body?: unknown) =>
    app.request(
      `/api/v1${path}`,
      {
        method,
        headers: { ...headers, ...(body ? { 'content-type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      },
      kit.env,
    );

  it('lists and resolves, locking the field when the platform side is kept', async () => {
    const list = (await (
      await call('GET', `/connections/${connId}/conflicts?status=open`)
    ).json()) as {
      items: { id: string; field: string; platformValue: string; externalValue: string }[];
    };
    expect(list.items).toMatchObject([
      { field: 'name', platformValue: 'Local', externalValue: 'Remote' },
    ]);
    const id = list.items[0]?.id;
    const url = `/connections/${connId}/conflicts/${id}/resolve`;
    const res = await call('POST', url, { keep: 'platform' });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ state: 'resolved', kept: 'platform' });
    expect(await first(kit.env.DB, 'SELECT field FROM connection_field_locks')).toMatchObject({
      field: 'name',
    });
    expect((await call('POST', url, { keep: 'platform' })).status).toBe(200);
    expect((await call('POST', url, { keep: 'external' })).status).toBe(409);
    const closed = (await (
      await call('GET', `/connections/${connId}/conflicts?status=open`)
    ).json()) as {
      items: unknown[];
    };
    expect(closed.items).toHaveLength(0);
    expect(
      (await call('POST', `/connections/${connId}/conflicts/nope/resolve`, { keep: 'platform' }))
        .status,
    ).toBe(404);
  });
});
