import { beforeEach, describe, expect, it } from 'vitest';
import { stampOf } from '../../connectors/demo/index.ts';
import { first, run } from '../../platform/db.ts';
import { ConflictError } from '../../platform/errors.ts';
import { emptyTotals } from './records.ts';
import { getConnection } from './repo.ts';
import { STUCK_MS } from './run-lost.ts';
import { inlineStep, seedConnectionWorkflow } from './runtime-fixtures.ts';
import { reconcileConnections, startSync } from './schedule.ts';
import { backfillInstanceId } from './schedule-ids.ts';
import { MAX_HANDOFFS, type SyncChain } from './sync-chain.ts';
import { executeSync, type SyncRunParams } from './sync-runner.ts';
import { createDemo, type Kit, makeKit, withWorkflow } from './test-kit.ts';

let kit: Kit;
let n = 0;
beforeEach(async () => {
  kit = await makeKit();
});

const at = (index: number) => stampOf({ anchor: undefined } as never, index);
const WINDOW = { since: at(2), until: at(14) };

async function demo(count: number) {
  const dto = await createDemo(kit, {
    config: { count },
    autoCreate: true,
    defaultTemplateId: kit.templateId,
    mapping: { memberName: { from: '/memberName' } },
  });
  await run(kit.env.DB, "UPDATE connections SET cursor = '0:4' WHERE id = ?", [dto.id]);
  return dto.id;
}

async function params(
  connectionId: string,
  extra: Partial<SyncRunParams> = {},
): Promise<SyncRunParams> {
  const conn = await getConnection(kit.env.DB, connectionId);
  const id = `bf-${kit.org.id.slice(-6)}-${++n}`;
  const p: SyncRunParams = {
    connectionId,
    orgId: kit.org.id,
    generation: conn?.generation ?? 1,
    credentialKeysetCommitment: kit.credentialKeysetCommitment,
    trigger: 'backfill',
    runId: id,
    instanceId: id,
    window: WINDOW,
    ...extra,
  };
  await seedConnectionWorkflow(kit.sctx, p);
  return p;
}

const refsOf = (): string[] => kit.seams.created.map((c) => c.externalRef).sort();
const cursorOf = async (id: string) => (await getConnection(kit.env.DB, id))?.cursor;
const runRow = (id: string) =>
  first<{ outcome: string; error_code: string | null; error_detail: string | null }>(
    kit.env.DB,
    'SELECT outcome, error_code, error_detail FROM connection_runs WHERE id = ?',
    [id],
  );

describe('a backfill across hand-offs', () => {
  it('carries its window and place, imports only the window, and leaves the cursor', async () => {
    const id = await demo(16);
    const { sctx, created } = withWorkflow(kit);
    const p = await params(id, { writeBudget: 1 });
    const step = inlineStep();
    const wf = { ...kit.sctx, env: sctx.env };
    await executeSync(wf, step, p);
    expect(created).toHaveLength(1);
    const next = created[0]?.params as { window: unknown; chain: SyncChain };
    expect(next.window).toEqual(WINDOW);
    expect(next.chain.cursor).toBe('0:10');
    await executeSync(wf, step, { ...p, chain: next.chain, window: WINDOW });
    expect(await refsOf()).toEqual(
      Array.from({ length: 12 }, (_, i) => `m-${String(i + 2).padStart(3, '0')}`),
    );
    expect(await cursorOf(id)).toBe('0:4');
    expect((await runRow(p.runId))?.outcome).toBe('changed');
  });

  it('hands off at the page cap with its window instead of stopping', async () => {
    const id = await demo(16);
    const { sctx, created } = withWorkflow(kit);
    const p = await params(id, { maxPages: 1 });
    await executeSync({ ...kit.sctx, env: sctx.env }, inlineStep(), p);
    const next = created[0]?.params as { window: unknown; chain: SyncChain };
    expect(next.window).toEqual(WINDOW);
    expect(next.chain.cursor).toBe('0:10');
  });

  it('ends in error naming the gap at the hand-off cap, and changes no schedule', async () => {
    const id = await demo(16);
    const before = await getConnection(kit.env.DB, id);
    const { sctx, created } = withWorkflow(kit);
    const chain: SyncChain = {
      seq: MAX_HANDOFFS,
      startedAt: 1,
      totals: emptyTotals(),
      samples: [],
      cursor: null,
    };
    const p = await params(id, { writeBudget: 1, chain });
    await executeSync({ ...kit.sctx, env: sctx.env }, inlineStep(), p);
    expect(created).toHaveLength(0);
    const row = await runRow(p.runId);
    expect(row?.error_code).toBe('BACKFILL_INCOMPLETE');
    expect(row?.error_detail).toContain('Backfill stopped before the end of its range.');
    expect(row?.error_detail).not.toContain('next run');
    const after = await getConnection(kit.env.DB, id);
    expect(after?.nextRunAt).toBe(before?.nextRunAt);
    expect(after?.health).toBe(before?.health);
    expect(after?.cursor).toBe('0:4');
  });

  it('leaves a normal run to resume from its own cursor', async () => {
    const id = await demo(16);
    const p = await params(id, { writeBudget: 100 });
    await executeSync(kit.sctx, inlineStep(), p);
    expect(await cursorOf(id)).toBe('0:4');
    const normal = await params(id, { trigger: 'schedule', writeBudget: 100 });
    delete normal.window;
    await executeSync(kit.sctx, inlineStep(), normal);
    expect(await cursorOf(id)).toBe('0:16');
    expect(await refsOf()).toContain('m-016');
    expect(await refsOf()).not.toContain('m-001');
  });
});

describe('one open run per connection', () => {
  const start = async (
    sctx: ReturnType<typeof withWorkflow>['sctx'],
    id: string,
    kind: 'backfill' | 'admin',
    window = WINDOW,
  ) => {
    const conn = await getConnection(kit.env.DB, id);
    if (!conn) throw new Error('no connection');
    kit.clock.advance(1000);
    const instanceId =
      kind === 'backfill'
        ? await backfillInstanceId(conn, kit.clock.now(), window)
        : `sync-x-admin-${kit.clock.now()}`;
    return startSync(
      sctx,
      conn,
      kind,
      instanceId,
      null,
      undefined,
      undefined,
      kind === 'backfill' ? window : undefined,
    );
  };

  it('returns the same run for the same window, and a new run once it finished', async () => {
    const id = await demo(5);
    const { sctx, created } = withWorkflow(kit, undefined, () => 'running');
    const first = await start(sctx, id, 'backfill');
    expect(await start(sctx, id, 'backfill')).toEqual(first);
    expect(created).toHaveLength(1);
    await run(kit.env.DB, "UPDATE connection_runs SET outcome = 'changed' WHERE id = ?", [
      first.runId,
    ]);
    const again = await start(sctx, id, 'backfill');
    expect(again.runId).not.toBe(first.runId);
  });

  it('refuses another window and a sync while a backfill is open, and a backfill during a sync', async () => {
    const id = await demo(5);
    const { sctx } = withWorkflow(kit, undefined, () => 'running');
    await start(sctx, id, 'backfill');
    await expect(start(sctx, id, 'backfill', { since: at(1), until: at(3) })).rejects.toMatchObject(
      { code: 'CONNECTION_SYNC_RUNNING', status: 409 },
    );
    await expect(start(sctx, id, 'admin')).rejects.toBeInstanceOf(ConflictError);

    const other = await demo(5);
    await start(sctx, other, 'admin');
    await expect(start(sctx, other, 'backfill')).rejects.toMatchObject({
      code: 'CONNECTION_SYNC_RUNNING',
    });
  });

  it('closes a backfill whose workflow failed to start, never recreating it', async () => {
    const id = await demo(5);
    const dead = withWorkflow(kit, async () => {
      throw new Error('boom');
    });
    await expect(start(dead.sctx, id, 'backfill')).rejects.toThrow('boom');
    const row = await first<{ outcome: string; trigger: string }>(
      kit.env.DB,
      'SELECT outcome, trigger FROM connection_runs WHERE connection_id = ?',
      [id],
    );
    expect(row).toMatchObject({ trigger: 'backfill', outcome: 'error' });
  });

  it('skips the scheduler tick while a backfill runs', async () => {
    const id = await demo(5);
    const { sctx, created } = withWorkflow(kit, undefined, () => 'running');
    await start(sctx, id, 'backfill');
    await run(kit.env.DB, 'UPDATE connections SET next_run_at = 1 WHERE id = ?', [id]);
    await reconcileConnections(sctx);
    expect(
      created.filter((c) => c.params.connectionId === id).map((c) => c.params.trigger),
    ).toEqual(['backfill']);
  });

  it('the scheduler reaps a lost backfill and runs on schedule', async () => {
    const id = await demo(5);
    const live = withWorkflow(kit, undefined, () => 'running');
    const started = await start(live.sctx, id, 'backfill');
    await run(kit.env.DB, 'UPDATE connections SET next_run_at = 1 WHERE id = ?', [id]);
    kit.clock.advance(STUCK_MS + 1000);
    const dead = withWorkflow(kit, undefined, () => 'errored');
    await reconcileConnections(dead.sctx);
    const lost = await runRow(started.runId);
    expect(lost).toMatchObject({ outcome: 'error', error_code: 'RUN_LOST' });
    expect(
      dead.created.filter((c) => c.params.connectionId === id).map((c) => c.params.trigger),
    ).toEqual(['schedule']);
  });
});
