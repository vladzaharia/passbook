import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectorError } from '../../connectors/types.ts';
import { countQueries } from '../../jobs/query-counter.ts';
import { all, first, run } from '../../platform/db.ts';
import { runFeeds } from './feed.ts';
import { dailyConnections, OPS_RETENTION_MS } from './jobs.ts';
import { OP_QUERY_RESERVE, runOps, WRITE_TIMEOUT_MS } from './ops.ts';
import {
  addEvent,
  advance,
  installWriter,
  outboundConnection,
  resetOps,
  seedOps,
  type Upstream,
} from './ops-test-fixtures.ts';
import { getConnection } from './repo.ts';
import { claimOp, laneHeads } from './repo-ops-queue.ts';
import { type Kit, makeKit } from './test-kit.ts';

let kit: Kit;
let upstream: Upstream;
beforeEach(async () => {
  kit = await makeKit();
  await resetOps(kit);
  upstream = installWriter();
});
afterEach(() => vi.restoreAllMocks());

const opRows = () =>
  all<{ state: string; attempts: number; next_at: number; last_error_code: string | null }>(
    kit.env.DB,
    'SELECT state, attempts, next_at, last_error_code FROM connection_ops ORDER BY event_seq',
  );
const withLog = (sink: unknown[]) =>
  ({
    ...kit.sctx,
    log: {
      ...kit.sctx.log,
      error: (_e: string, d?: Record<string, unknown>) => sink.push(d?.code),
    },
  }) as typeof kit.sctx;
/** Heads `n` ops of one lane from event `from` on. */
async function lane(n: number, from = 1) {
  const conn = await outboundConnection(kit, 1);
  for (let i = 0; i < n; i++)
    await addEvent(kit, conn.passIds[0] as string, 'pass.updated', from + i);
  await runFeeds(kit.sctx);
  return conn;
}

describe('claim hold', () => {
  it('aborts a write before its claim lapses, so a slow write is not sent twice', async () => {
    await lane(1);
    const real = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) =>
      real(ms === WRITE_TIMEOUT_MS ? 20 : ms),
    );
    let aborted = false;
    upstream.gate = (signal) =>
      new Promise((resolve, reject) => {
        const cut = setTimeout(resolve, 400);
        signal.addEventListener('abort', () => {
          clearTimeout(cut);
          aborted = true;
          reject(new ConnectorError('TIMEOUT'));
        });
      });
    await runOps(kit.sctx);
    expect(WRITE_TIMEOUT_MS).toBeLessThan(5 * 60_000);
    expect(aborted).toBe(true);
    await runOps(kit.sctx);
    expect(upstream.writes).toHaveLength(1);
    expect(await opRows()).toMatchObject([{ state: 'pending', attempts: 1 }]);
  });

  it('sends a claimed op again only after its hold has expired', async () => {
    await lane(1);
    const [op] = await laneHeads(kit.env.DB, kit.clock.now(), 10, 10);
    await claimOp(kit.env.DB, op as never, kit.clock.now(), 5 * 60_000);
    await runOps(kit.sctx);
    expect(upstream.writes).toHaveLength(0);
    advance(kit, 5 * 60_000 + 1);
    await runOps(kit.sctx);
    expect(upstream.writes.map((w) => w.attempt)).toEqual([2]);
  });

  it('logs CONNECTION_OP_SETTLE_LOST when the op moved before its settle', async () => {
    await lane(1);
    upstream.gate = async () => {
      await run(kit.env.DB, 'UPDATE connection_ops SET attempts = attempts + 5');
    };
    const codes: unknown[] = [];
    await runOps(withLog(codes));
    expect(codes).toContain('CONNECTION_OP_SETTLE_LOST');
  });

  it('takes no budget for a claim another tick won', async () => {
    await lane(1);
    let release = () => {};
    upstream.gate = () => new Promise<void>((r) => (release = r));
    const a = runOps(kit.sctx);
    const b = runOps(kit.sctx);
    await new Promise((r) => setTimeout(r, 50));
    release();
    await Promise.all([a, b]);
    const spent = await first<{ count: number }>(
      kit.env.DB,
      "SELECT count FROM counters WHERE key = 'cx:probe'",
    );
    expect(spent?.count).toBe(1);
  });
});

describe('connection stops', () => {
  it('stops on a setup failure that is not marked permanent, after one op', async () => {
    const { id, passIds } = await outboundConnection(kit, 3);
    for (const p of passIds) await addEvent(kit, p, 'pass.updated', 1);
    upstream.failure = new ConnectorError('CONFIG', { permanent: false });
    await runFeeds(kit.sctx);
    await runOps(kit.sctx);
    expect(upstream.writes).toHaveLength(1);
    expect(await getConnection(kit.env.DB, id)).toMatchObject({
      enabled: false,
      lastErrorCode: 'CONFIG',
    });
    expect((await opRows()).map((o) => [o.state, o.attempts])).toEqual([
      ['pending', 0],
      ['pending', 0],
      ['pending', 0],
    ]);
  });

  it('resumes the lane from its first op once the connection is turned back on', async () => {
    const { id } = await lane(3);
    upstream.failure = new ConnectorError('FORBIDDEN', { permanent: true });
    await runOps(kit.sctx);
    upstream.failure = null;
    await run(kit.env.DB, 'UPDATE connections SET enabled = 1 WHERE id = ?', [id]);
    advance(kit, 1000);
    await runOps(kit.sctx);
    expect(upstream.writes.map((w) => w.fields.version)).toEqual([1, 1, 2, 3]);
    expect((await opRows()).map((o) => o.state)).toEqual(['done', 'done', 'done']);
  });
});

describe('retention keeps a blocked lane', () => {
  it('drops an old dead op only when no pending op follows it', async () => {
    const { id } = await lane(2);
    await run(
      kit.env.DB,
      "UPDATE connection_ops SET state = 'dead' WHERE event_seq = (SELECT min(event_seq) FROM connection_ops)",
    );
    advance(kit, OPS_RETENTION_MS + 1000);
    await dailyConnections(kit.sctx);
    expect((await opRows()).map((o) => o.state)).toEqual(['dead', 'pending']);
    await run(
      kit.env.DB,
      "UPDATE connection_ops SET state = 'done', updated_at = 1 WHERE state = 'pending' AND connection_id = ?",
      [id],
    );
    await run(kit.env.DB, 'UPDATE connection_ops SET updated_at = 1');
    await dailyConnections(kit.sctx);
    expect(await opRows()).toEqual([]);
  });
});

describe('lane heads', () => {
  it('serves another connection past a paused one with older events', async () => {
    const a = await outboundConnection(kit, 1);
    const b = await outboundConnection(kit, 1);
    await seedOps(kit, a.id, 250, -1000);
    await run(kit.env.DB, 'UPDATE connections SET enabled = 0 WHERE id = ?', [a.id]);
    await addEvent(kit, b.passIds[0] as string, 'pass.updated', 7);
    await runFeeds(kit.sctx);
    const heads = await laneHeads(kit.env.DB, kit.clock.now(), 100, 20);
    expect(heads.map((h) => h.connection_id)).toEqual([b.id]);
    await runOps(kit.sctx);
    expect(upstream.writes.map((w) => w.fields.version)).toEqual([7]);
  });

  it('takes at most the per-connection share of lanes, so another connection is served', async () => {
    const a = await outboundConnection(kit, 1);
    const b = await outboundConnection(kit, 1);
    await seedOps(kit, a.id, 250, -1000);
    await addEvent(kit, b.passIds[0] as string, 'pass.updated', 7);
    await runFeeds(kit.sctx);
    const heads = await laneHeads(kit.env.DB, kit.clock.now(), 100, 20);
    expect(heads.filter((h) => h.connection_id === a.id)).toHaveLength(20);
    expect(heads.filter((h) => h.connection_id === b.id)).toHaveLength(1);
  });
});

describe('one dispatch fits its query reserve', () => {
  /** Queries of a tick with one op, less the head read. */
  async function spent(setup: () => Promise<void>) {
    await resetOps(kit);
    await setup();
    const counter = countQueries(kit.env);
    await runOps({ ...kit.sctx, env: counter.env });
    return counter.count() - 1;
  }

  it('covers the success, tombstone, stop, rate limit and lost settle paths', async () => {
    const counts: Record<string, number> = {};
    const one = async (
      name: string,
      type: 'pass.updated' | 'pass.voided',
      arm = async () => {},
    ) => {
      counts[name] = await spent(async () => {
        const { passIds } = await outboundConnection(kit, 1);
        await addEvent(kit, passIds[0] as string, type, 1);
        await runFeeds(kit.sctx);
        await arm();
      });
      upstream.failure = null;
      await run(kit.env.DB, 'DROP TRIGGER IF EXISTS no_done');
    };
    await one('update', 'pass.updated');
    await one('create', 'pass.updated', async () => {
      await run(kit.env.DB, 'DELETE FROM connection_links');
      await run(kit.env.DB, "UPDATE connection_ops SET kind = 'create'");
    });
    await one('tombstone', 'pass.voided');
    await one('stop', 'pass.updated', async () => {
      upstream.failure = new ConnectorError('FORBIDDEN', { permanent: true });
    });
    await one('rate', 'pass.updated', async () => {
      upstream.failure = new ConnectorError('RATE_LIMITED', { retryAfterMs: 1000 });
    });
    await one('lost settle', 'pass.voided', async () => {
      await run(
        kit.env.DB,
        "CREATE TRIGGER no_done BEFORE UPDATE ON connection_ops WHEN NEW.state = 'done' BEGIN SELECT RAISE(ABORT, 'boom'); END",
      );
    });
    expect(Math.max(...Object.values(counts))).toBeLessThanOrEqual(OP_QUERY_RESERVE);
  });
});
