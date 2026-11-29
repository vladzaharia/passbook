import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectorError } from '../../connectors/types.ts';
import { all, first, run } from '../../platform/db.ts';
import { runFeed, runFeeds } from './feed.ts';
import { runOps } from './ops.ts';
import { applyInboundDelete } from './ops-inbound.ts';
import {
  addEvent,
  advance,
  installWriter,
  outboundConnection,
  resetOps,
  type Upstream,
} from './ops-test-fixtures.ts';
import { getConnection } from './repo.ts';
import { getOutbound, type OutboundRow } from './repo-ops.ts';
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
    const conn = await outboundConnection(kit);
    await run(kit.env.DB, 'DELETE FROM connection_outbound WHERE connection_id = ?', [conn.id]);
    await addEvent(kit, conn.passIds[0] as string, 'pass.updated', 1);
    await runFeeds(kit.sctx);
    await tick();
    expect(upstream.writes).toEqual([]);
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
    const { passIds } = await outboundConnection(kit, 2);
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
    await addEvent(kit, passIds[0] as string, 'pass.voided', 0);
    await tick();
    expect(upstream.writes[0]).toMatchObject({ kind: 'delete', externalId: 'ref-0' });
    const link = await first<{ state: string }>(
      kit.env.DB,
      "SELECT state FROM connection_links WHERE connection_id = ? AND role = 'primary'",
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
    const target = async () => (await getOutbound(kit.env.DB, id)) as OutboundRow;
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
      await applyInboundDelete(kit.sctx, conn as never, 'record', 'ref-0');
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
