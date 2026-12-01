import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { connectors } from '../../connectors/registry.ts';
import { type AnyConnector, ConnectorError, type QueuedWriteOp } from '../../connectors/types.ts';
import { countQueries } from '../../jobs/query-counter.ts';
import { all, first, run } from '../../platform/db.ts';
import { FEED_QUERY_SHARE, runFeed, runFeeds } from './feed.ts';
import { OPS_QUERY_SHARE, runOps } from './ops.ts';
import { applyInboundDelete } from './ops-inbound.ts';
import {
  addEvent,
  advance,
  createdByConnection,
  installWriter,
  outboundConnection,
  resetOps,
  seedOps,
  type Upstream,
} from './ops-test-fixtures.ts';
import { getConnection } from './repo.ts';
import { getOutbound, type OutboundRow, setOutbound } from './repo-ops.ts';
import { createDemo, type Kit, linkedPass, makeKit } from './test-kit.ts';

let kit: Kit;
let upstream: Upstream;
beforeEach(async () => {
  kit = await makeKit();
  await resetOps(kit);
  upstream = installWriter();
});
afterEach(() => vi.restoreAllMocks());

const opRows = () =>
  all<{ event_seq: number; state: string; attempts: number; last_error_code: string | null }>(
    kit.env.DB,
    'SELECT event_seq, state, attempts, last_error_code FROM connection_ops ORDER BY event_seq',
  );
const tick = async () => {
  await runFeeds(kit.sctx);
  await runOps(kit.sctx);
};

describe('outbound feed and dispatch', () => {
  it('writes a lane in event order and retries an op under the same id', async () => {
    const { passIds } = await outboundConnection(kit);
    const [pass] = passIds as [string];
    for (const v of [1, 2, 3]) await addEvent(kit, pass, 'pass.updated', v);
    upstream.failure = new ConnectorError('UPSTREAM');
    await tick();
    expect(upstream.writes.map((w) => w.fields.version)).toEqual([1]);
    expect((await opRows()).map((o) => o.state)).toEqual(['pending', 'pending', 'pending']);
    upstream.failure = null;
    advance(kit, 3_600_000);
    await runOps(kit.sctx);
    expect(upstream.writes.map((w) => w.fields.version)).toEqual([1, 1, 2, 3]);
    expect(upstream.writes[1]?.opId).toBe(upstream.writes[0]?.opId);
    expect(upstream.writes.map((w) => w.attempt)).toEqual([1, 2, 1, 1]);
    expect((await opRows()).map((o) => o.state)).toEqual(['done', 'done', 'done']);
  });

  it('queues each event once however often the feed runs or the cursor is rewound', async () => {
    const { id, passIds } = await outboundConnection(kit);
    await addEvent(kit, passIds[0] as string, 'pass.updated', 1);
    await addEvent(kit, passIds[0] as string, 'pass.updated', 2);
    await runFeeds(kit.sctx);
    await run(kit.env.DB, 'UPDATE connection_outbound SET cursor = 0 WHERE connection_id = ?', [
      id,
    ]);
    await runFeeds(kit.sctx);
    await runFeeds(kit.sctx);
    expect(await opRows()).toHaveLength(2);
  });

  it('does not replay history from before outbound was turned on', async () => {
    const conn = await createDemo(kit);
    const pass = await linkedPass(kit, conn.id, 'ref-h');
    await addEvent(kit, pass.id, 'pass.updated', 1);
    await setOutbound(kit.env.DB, kit.org.id, conn.id, true, kit.clock.now());
    await tick();
    expect(upstream.writes).toEqual([]);
    await addEvent(kit, pass.id, 'pass.updated', 2);
    await tick();
    expect(upstream.writes.map((w) => w.fields.version)).toEqual([2]);
  });

  it('holds ops over the provider budget and sends them next minute', async () => {
    upstream = installWriter(2);
    const { passIds } = await outboundConnection(kit, 3);
    for (const [i, id] of passIds.entries()) await addEvent(kit, id, 'pass.updated', i + 1);
    await tick();
    expect(upstream.writes).toHaveLength(2);
    expect((await opRows()).map((o) => [o.state, o.attempts])).toEqual([
      ['done', 1],
      ['done', 1],
      ['pending', 0],
    ]);
    advance(kit, 60_000);
    await runOps(kit.sctx);
    expect(upstream.writes).toHaveLength(3);
  });

  it('leaves passes and links untouched when the vendor refuses auth', async () => {
    const { id: connectionId, passIds } = await outboundConnection(kit, 2);
    await createdByConnection(kit, connectionId);
    for (const id of passIds) await addEvent(kit, id, 'pass.voided', 0);
    upstream.failure = new ConnectorError('AUTH', { permanent: false });
    const before = await all(
      kit.env.DB,
      'SELECT id, status, version, modified_at FROM passes ORDER BY id',
    );
    const links = await all(
      kit.env.DB,
      'SELECT id, state, updated_at FROM connection_links ORDER BY id',
    );
    await tick();
    expect(upstream.writes).toHaveLength(1);
    expect((await opRows()).map((o) => [o.state, o.last_error_code])).toEqual([
      ['pending', 'AUTH'],
      ['pending', null],
    ]);
    expect(
      await all(kit.env.DB, 'SELECT id, status, version, modified_at FROM passes ORDER BY id'),
    ).toEqual(before);
    expect(
      await all(kit.env.DB, 'SELECT id, state, updated_at FROM connection_links ORDER BY id'),
    ).toEqual(links);
  });

  it('tombstones the link after an outbound delete on void', async () => {
    const { id, passIds } = await outboundConnection(kit);
    await createdByConnection(kit, id);
    await addEvent(kit, passIds[0] as string, 'pass.voided', 0);
    await tick();
    expect(upstream.writes[0]).toMatchObject({ kind: 'delete', externalId: 'ref-0' });
    const link = await first<{ state: string }>(
      kit.env.DB,
      'SELECT state FROM connection_links WHERE connection_id = ?',
      [id],
    );
    expect(link?.state).toBe('tombstoned');
  });

  it('logs CONNECTION_FEED_GAP when rows past the cursor were deleted', async () => {
    const { id, passIds } = await outboundConnection(kit);
    const seqs: number[] = [];
    for (const v of [1, 2, 3])
      seqs.push(await addEvent(kit, passIds[0] as string, 'pass.updated', v));
    const codes: unknown[] = [];
    const log = {
      ...kit.sctx.log,
      error: (_event: string, data?: Record<string, unknown>) => codes.push(data?.code),
    };
    const sctx = { ...kit.sctx, log } as typeof kit.sctx;
    const target = async () => (await getOutbound(kit.env.DB, kit.org.id, id)) as OutboundRow;
    await runFeed(sctx, await target(), { batchSize: 1 });
    await run(kit.env.DB, 'DELETE FROM event_feed WHERE seq = ?', [seqs[1] as number]);
    await runFeed(sctx, await target(), { batchSize: 1 });
    expect(codes).toEqual(['CONNECTION_FEED_GAP']);
    await runFeed(sctx, await target());
    await runOps(kit.sctx);
    expect(upstream.writes.map((w) => w.fields.version)).toEqual([1, 3]);
  });
});

describe('inbound delete of a linked object', () => {
  const cases = [
    ['flag', 1],
    ['void', 1],
    ['keep', 0],
  ] as const;
  for (const [onMissing, count] of cases) {
    it(`follows on_missing=${onMissing} and tombstones the link`, async () => {
      const { id, passIds } = await outboundConnection(kit, 1, { onMissing });
      const conn = await getConnection(kit.env.DB, id);
      await applyInboundDelete(kit.sctx, conn as never, 'ref-0');
      expect(kit.seams.missing).toHaveLength(count);
      if (count)
        expect(kit.seams.missing[0]).toMatchObject({ passId: passIds[0], mode: onMissing });
      const link = await first<{ state: string }>(
        kit.env.DB,
        "SELECT state FROM connection_links WHERE connection_id = ? AND role = 'primary'",
        [id],
      );
      expect(link?.state).toBe('tombstoned');
    });
  }
});

describe('dispatch safety', () => {
  it('sends a lane head once when two ticks overlap', async () => {
    const { passIds } = await outboundConnection(kit);
    await addEvent(kit, passIds[0] as string, 'pass.updated', 1);
    await runFeeds(kit.sctx);
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    upstream.gate = () => held;
    const a = runOps(kit.sctx);
    const b = runOps(kit.sctx);
    await new Promise((r) => setTimeout(r, 50));
    release();
    await Promise.all([a, b]);
    expect(upstream.writes).toHaveLength(1);
    expect((await opRows()).map((o) => [o.state, o.attempts])).toEqual([['done', 1]]);
  });

  it('does not send the write again when link bookkeeping fails after it', async () => {
    const { id, passIds } = await outboundConnection(kit);
    await createdByConnection(kit, id);
    await addEvent(kit, passIds[0] as string, 'pass.voided', 0);
    await runFeeds(kit.sctx);
    const codes: unknown[] = [];
    const log = {
      ...kit.sctx.log,
      error: (_event: string, data?: Record<string, unknown>) => codes.push(data?.code),
    };
    await run(
      kit.env.DB,
      `CREATE TRIGGER fail_tombstone BEFORE UPDATE ON connection_links
       BEGIN SELECT RAISE(ABORT, 'boom'); END`,
    );
    const sctx = { ...kit.sctx, log } as typeof kit.sctx;
    await runOps(sctx);
    await run(kit.env.DB, 'DROP TRIGGER fail_tombstone');
    advance(kit, 3_600_000);
    await runOps(sctx);
    expect(upstream.writes).toHaveLength(1);
    expect(codes).toContain('CONNECTION_OP_LINK_FAILED');
    expect((await opRows()).map((o) => [o.state, o.last_error_code])).toEqual([
      ['done', 'LINK_FAILED'],
    ]);
  });

  it('stops the connection on a permanent upstream error and leaves its op pending, unspent', async () => {
    const { id, passIds } = await outboundConnection(kit, 2);
    for (const p of passIds) await addEvent(kit, p, 'pass.updated', 1);
    upstream.failure = new ConnectorError('FORBIDDEN', { permanent: true });
    await tick();
    expect(upstream.writes).toHaveLength(1);
    expect((await opRows()).map((o) => [o.state, o.attempts, o.last_error_code])).toEqual([
      ['pending', 0, 'FORBIDDEN'],
      ['pending', 0, null],
    ]);
    const conn = await getConnection(kit.env.DB, id);
    expect(conn).toMatchObject({ enabled: false, lastErrorCode: 'FORBIDDEN' });
    advance(kit, 3_600_000);
    await runOps(kit.sctx);
    expect(upstream.writes).toHaveLength(1);
  });

  it('closes the provider budget for the window on RATE_LIMITED', async () => {
    const { passIds } = await outboundConnection(kit, 3);
    for (const p of passIds) await addEvent(kit, p, 'pass.updated', 1);
    upstream.failure = new ConnectorError('RATE_LIMITED', { retryAfterMs: 1_000 });
    await tick();
    upstream.failure = null;
    await runOps(kit.sctx);
    expect(upstream.writes).toHaveLength(1);
    advance(kit, 60_000);
    await runOps(kit.sctx);
    expect(upstream.writes.length).toBeGreaterThan(1);
  });
});

describe('shared provider budget and fairness', () => {
  it('holds a connection to the connector cap however high its own setting is', async () => {
    upstream = installWriter(2);
    const { id, passIds } = await outboundConnection(kit, 3);
    await run(kit.env.DB, 'UPDATE connections SET requests_per_minute = 6000 WHERE id = ?', [id]);
    for (const [i, p] of passIds.entries()) await addEvent(kit, p, 'pass.updated', i + 1);
    await tick();
    expect(upstream.writes).toHaveLength(2);
  });

  it('enforces the connection limit under its own counter, not the provider budget', async () => {
    upstream = installWriter(100);
    const a = await outboundConnection(kit, 3);
    await run(kit.env.DB, 'UPDATE connections SET requests_per_minute = 1 WHERE id = ?', [a.id]);
    for (const [i, p] of a.passIds.entries()) await addEvent(kit, p, 'pass.updated', i + 1);
    await tick();
    expect(upstream.writes).toHaveLength(1);
    const spent = await first<{ count: number }>(
      kit.env.DB,
      "SELECT count FROM counters WHERE key = 'cx:probe'",
    );
    expect(spent?.count).toBe(1);
  });

  it('keeps a paused connection with many lanes from stopping another connection', async () => {
    const a = await outboundConnection(kit, 1);
    const b = await outboundConnection(kit, 1);
    await seedOps(kit, a.id, 250, -1000);
    await run(kit.env.DB, 'UPDATE connections SET enabled = 0 WHERE id = ?', [a.id]);
    await addEvent(kit, b.passIds[0] as string, 'pass.updated', 7);
    await runFeeds(kit.sctx);
    await runOps(kit.sctx);
    expect(upstream.writes.map((w) => w.fields.version)).toEqual([7]);
  });

  it('keeps an AUTH-failing connection with many lanes from stopping another connection', async () => {
    const a = await outboundConnection(kit, 1);
    const b = await outboundConnection(kit, 1);
    await seedOps(kit, a.id, 250, -1000);
    upstream.failure = new ConnectorError('AUTH');
    upstream.failureFor = a.id;
    await addEvent(kit, b.passIds[0] as string, 'pass.updated', 7);
    await runFeeds(kit.sctx);
    await runOps(kit.sctx);
    expect(upstream.writes.filter((w) => w.fields.version === 7)).toHaveLength(1);
    expect(upstream.writes.length).toBeLessThanOrEqual(2);
  });
});

describe('one tick fits the minute cron query share', () => {
  it('stays within the ops share however many lanes are due', async () => {
    for (let i = 0; i < 6; i++)
      await seedOps(kit, (await outboundConnection(kit, 1)).id, 40, i * 40 + 1);
    const counter = countQueries(kit.env);
    await runOps({ ...kit.sctx, env: counter.env });
    expect(upstream.writes.length).toBeGreaterThan(10);
    expect(counter.count()).toBeLessThanOrEqual(OPS_QUERY_SHARE);
  });

  it('stays within the feed share however many connections have news', async () => {
    for (let i = 0; i < 30; i++) {
      const c = await outboundConnection(kit, 1);
      await addEvent(kit, c.passIds[0] as string, 'pass.updated', i + 1);
    }
    const counter = countQueries(kit.env);
    await runFeeds({ ...kit.sctx, env: counter.env });
    expect(counter.count()).toBeLessThanOrEqual(FEED_QUERY_SHARE);
    expect(await opRows()).not.toHaveLength(0);
  });
});

describe('upstream object identity', () => {
  it('sends a create and a later update of one pass to one upstream object', async () => {
    const { passIds } = await outboundConnection(kit);
    const [pass] = passIds as [string];
    await run(kit.env.DB, 'DELETE FROM connection_links');
    const seen: string[] = [];
    const writer = upstream;
    writer.writes = [];
    const get = connectors.get.bind(connectors) as (t: string) => AnyConnector | undefined;
    const base = get('demo') as AnyConnector;
    vi.spyOn(connectors, 'get').mockImplementation((type) =>
      type === 'demo'
        ? ({
            ...base,
            mapEvent: (_cc: unknown, event: { data: Record<string, unknown> }) => [
              {
                object: 'member',
                kind: event.data.version === 1 ? 'create' : 'update',
                fields: { version: Number(event.data.version) },
              },
            ],
            write: async (_cc: unknown, op: QueuedWriteOp) => {
              writer.writes.push(op);
              seen.push(op.externalId ?? 'none');
              return { status: 'ok', externalId: 'obj-1' };
            },
          } as unknown as AnyConnector)
        : get(type),
    );
    await addEvent(kit, pass, 'pass.updated', 1);
    await addEvent(kit, pass, 'pass.updated', 2);
    await tick();
    expect(seen).toEqual(['none', 'obj-1']);
  });
});
