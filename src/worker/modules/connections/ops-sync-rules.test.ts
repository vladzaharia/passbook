import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import demo from '../../connectors/demo/index.ts';
import type { AnyConnector } from '../../connectors/types.ts';
import { all, first } from '../../platform/db.ts';
import { ValidationError } from '../../platform/errors.ts';
import { connectorInfo } from './dto.ts';
import { runFeeds } from './feed.ts';
import { runOps } from './ops.ts';
import { getConnectionOutbound, setConnectionOutbound } from './ops-api.ts';
import {
  addEvent,
  createdByConnection,
  installWriter,
  outboundConnection,
  resetOps,
  type Upstream,
} from './ops-test-fixtures.ts';
import { getOutbound, setOutbound } from './repo-ops.ts';
import { createDemo, type Kit, makeKit } from './test-kit.ts';

let kit: Kit;
let upstream: Upstream;
beforeEach(async () => {
  kit = await makeKit();
  await resetOps(kit);
  upstream = installWriter();
});
afterEach(() => vi.restoreAllMocks());

const tick = async () => {
  await runFeeds(kit.sctx);
  await runOps(kit.sctx);
};
const outboundRow = (id: string) => getOutbound(kit.env.DB, kit.org.id, id);

describe('delete on void', () => {
  it('keeps the vendor record when off: the delete is never queued, updates still are', async () => {
    const { id, passIds } = await outboundConnection(kit);
    await createdByConnection(kit, id);
    await setOutbound(kit.env.DB, kit.org.id, id, true, kit.clock.now(), false);
    await addEvent(kit, passIds[0] as string, 'pass.updated', 1);
    await addEvent(kit, passIds[0] as string, 'pass.voided', 0);
    await tick();
    expect(upstream.writes.map((w) => w.kind)).toEqual(['update']);
    const ops = await all<{ kind: string }>(kit.env.DB, 'SELECT kind FROM connection_ops');
    expect(ops.map((o) => o.kind)).toEqual(['update']);
    const link = await first<{ state: string }>(
      kit.env.DB,
      'SELECT state FROM connection_links WHERE connection_id = ?',
      [id],
    );
    expect(link?.state).toBe('active');
  });

  it('deletes the vendor record and tombstones the link when on', async () => {
    const { id, passIds } = await outboundConnection(kit);
    await createdByConnection(kit, id);
    await addEvent(kit, passIds[0] as string, 'pass.voided', 0);
    await tick();
    expect(upstream.writes.map((w) => w.kind)).toEqual(['delete']);
    const link = await first<{ state: string }>(
      kit.env.DB,
      'SELECT state FROM connection_links WHERE connection_id = ?',
      [id],
    );
    expect(link?.state).toBe('tombstoned');
  });

  it('never deletes a record this connection did not create, even with the rule on', async () => {
    const { passIds } = await outboundConnection(kit);
    await addEvent(kit, passIds[0] as string, 'pass.voided', 0);
    await tick();
    expect(upstream.writes).toEqual([]);
    expect(await all(kit.env.DB, 'SELECT id FROM connection_ops')).toEqual([]);
  });

  it('is set by the outbound call and kept when left out', async () => {
    const { id } = await outboundConnection(kit);
    const off = await setConnectionOutbound(kit.sctx, kit.actor, id, true, false);
    expect(off).toMatchObject({ enabled: true, deleteOnVoid: false });
    const on = await setConnectionOutbound(kit.sctx, kit.actor, id, true, true);
    expect(on.deleteOnVoid).toBe(true);
    const kept = await setConnectionOutbound(kit.sctx, kit.actor, id, false);
    expect(kept).toMatchObject({ enabled: false, deleteOnVoid: true });
  });

  it('is read back with the backlog, off before it was ever set', async () => {
    const { id } = await outboundConnection(kit);
    await setConnectionOutbound(kit.sctx, kit.actor, id, true, true);
    expect(await getConnectionOutbound(kit.sctx, id)).toEqual({
      enabled: true,
      deleteOnVoid: true,
      pending: 0,
      dead: 0,
    });
  });
});

describe('create with sync rules', () => {
  it('saves outbound and the delete rule with the connection, from the newest event', async () => {
    const { passIds } = await outboundConnection(kit);
    const seq = await addEvent(kit, passIds[0] as string, 'pass.updated', 1);
    const made = await createDemo(kit, { outbound: true, deleteOnVoid: true });
    expect(made.outbound).toEqual({ enabled: true, deleteOnVoid: true });
    expect(await outboundRow(made.id)).toMatchObject({
      enabled: 1,
      delete_on_void: 1,
      cursor: seq,
    });
  });

  it('writes no outbound row when neither rule is given', async () => {
    const made = await createDemo(kit);
    expect(made.outbound).toEqual({ enabled: false, deleteOnVoid: false });
    expect(await outboundRow(made.id)).toBeNull();
  });

  it('refuses outbound or a delete rule on a connector that cannot, and creates nothing', async () => {
    vi.restoreAllMocks();
    const before = await first<{ n: number }>(kit.env.DB, 'SELECT COUNT(*) AS n FROM connections');
    await expect(createDemo(kit, { outbound: true })).rejects.toBeInstanceOf(ValidationError);
    await expect(createDemo(kit, { deleteOnVoid: true })).rejects.toBeInstanceOf(ValidationError);
    const after = await first<{ n: number }>(kit.env.DB, 'SELECT COUNT(*) AS n FROM connections');
    expect(after?.n).toBe(before?.n);
  });
});

describe('connector info', () => {
  it('lists the OAuth scopes and is empty without OAuth', () => {
    const oauth = {
      ...demo,
      oauth: {
        hosts: ['auth.acme.example'],
        authorizeUrl: () => 'https://auth.acme.example/a',
        tokenUrl: () => 'https://auth.acme.example/t',
        scopes: () => ['read_customers', 'write_customers'],
      },
    } as unknown as AnyConnector;
    expect(connectorInfo(oauth).oauthScopes).toEqual(['read_customers', 'write_customers']);
    expect(connectorInfo(demo as AnyConnector).oauthScopes).toEqual([]);
  });
});
