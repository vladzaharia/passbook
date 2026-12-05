import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { all, first, run } from '../../platform/db.ts';
import * as actions from './actions.ts';
import { resetDeps, setDeps } from './deps.ts';
import { getConnection } from './repo.ts';
import { inlineStep, seedConnectionWorkflow } from './runtime-fixtures.ts';
import * as schedule from './schedule.ts';
import * as service from './service.ts';
import { executeSync } from './sync-runner.ts';
import { type Kit, linkedPass, makeKit } from './test-kit.ts';

let kit: Kit;
let body: () => Response;
afterEach(() => {
  vi.restoreAllMocks();
  resetDeps();
});
beforeEach(async () => {
  kit = await makeKit();
  vi.spyOn(actions, 'syncNow').mockResolvedValue({ runId: 'applied-run' } as never);
  vi.spyOn(schedule, 'startSync').mockResolvedValue({ runId: 'r', workflowInstanceId: 'r' });
  setDeps({ fetchImpl: async () => body() });
});

const URL_ = 'https://docs.google.com/spreadsheets/d/e/2PACX-abc/pub?gid=0&single=true&output=csv';
const csv = (ids: string[], tag = '') =>
  new Response(`Id,Name\n${ids.map((id) => `${id},Name ${id}${tag}`).join('\n')}`);
const ids = (n: number, from = 0) => Array.from({ length: n }, (_, i) => `r-${from + i}`);

async function connect(onMissing: 'keep' | 'flag' | 'void', live: string[]) {
  const dto = await service.create(kit.sctx, kit.actor, {
    orgId: kit.org.id,
    connectorType: 'csv-url',
    name: 'Sheet',
    config: { url: URL_, idColumn: 'Id' },
    mode: 'poll',
    onMissing,
    mapping: { memberName: { from: '/Name' } },
  } as never);
  const passes = new Map<string, string>();
  for (const ref of live) passes.set(ref, (await linkedPass(kit, dto.id, ref)).id);
  return { id: dto.id, passes };
}

let n = 0;
async function sync(connectionId: string): Promise<string | null> {
  const conn = await getConnection(kit.env.DB, connectionId);
  const runId = `csv-run-${++n}`;
  const params = {
    connectionId,
    orgId: kit.org.id,
    generation: conn?.generation ?? 1,
    credentialKeysetCommitment: kit.credentialKeysetCommitment,
    trigger: 'admin' as const,
    runId,
    instanceId: runId,
  };
  await seedConnectionWorkflow(kit.sctx, params);
  await executeSync(kit.sctx, inlineStep(), params);
  return (await getConnection(kit.env.DB, connectionId))?.cursor ?? null;
}

const reset = () => {
  kit.seams.applied.length = 0;
  kit.seams.missing.length = 0;
  kit.seams.created.length = 0;
};
const tombstones = async (connectionId: string) =>
  (
    await first<{ n: number }>(
      kit.env.DB,
      "SELECT COUNT(*) AS n FROM connection_links WHERE connection_id = ? AND state = 'tombstoned'",
      [connectionId],
    )
  )?.n;

describe('csv-url removals through the sync engine', () => {
  it('voids the pass of a removed row and keeps the link (rule 1)', async () => {
    const { id, passes } = await connect('void', ids(5));
    body = () => csv(ids(5));
    await sync(id);
    reset();
    body = () => csv(ids(4));
    expect(await sync(id)).toMatch(/^c1:done::/);
    expect(kit.seams.missing).toEqual([{ passId: passes.get('r-4'), mode: 'void' }]);
    expect(await tombstones(id)).toBe(0);
  });

  it('flags with flag and only marks synced with keep (rule 2)', async () => {
    const flag = await connect('flag', ids(3));
    body = () => csv(ids(2));
    await sync(flag.id);
    expect(kit.seams.missing).toEqual([{ passId: flag.passes.get('r-2'), mode: 'flag' }]);
    reset();
    const keep = await connect('keep', ids(3, 10));
    body = () => csv(ids(2, 10));
    await sync(keep.id);
    expect(kit.seams.missing).toEqual([]);
  });

  it('updates the same pass when a removed row comes back (rule 4)', async () => {
    const { id, passes } = await connect('flag', ids(3));
    body = () => csv(ids(3));
    await sync(id);
    body = () => csv(ids(2));
    await sync(id);
    reset();
    body = () => csv(ids(3), ' again');
    await sync(id);
    expect(kit.seams.created).toEqual([]);
    expect(kit.seams.applied.map((a) => a.passId)).toContain(passes.get('r-2'));
  });

  it('removes nothing when the fetch fails, and keeps the cursor (rule 7)', async () => {
    const { id } = await connect('void', ids(5));
    body = () => csv(ids(5));
    const before = await sync(id);
    reset();
    body = () => new Response('down', { status: 503 });
    expect(await sync(id)).toBe(before);
    body = () => new Response('Id,Name\n"unterminated');
    expect(await sync(id)).toBe(before);
    expect(kit.seams.missing).toEqual([]);
  });

  it('holds 60 removals of 100 before any void is applied (rule 9)', async () => {
    const { id } = await connect('void', ids(100));
    body = () => csv(ids(40));
    await sync(id);
    expect(kit.seams.missing).toEqual([]);
    const hold = await first<{ planned: number; live: number }>(
      kit.env.DB,
      'SELECT planned, live FROM connection_void_holds WHERE connection_id = ?',
      [id],
    );
    expect(hold).toMatchObject({ planned: 60, live: 100 });
  });

  it('does not resend a voided pass until the next revision, then rechecks after an unvoid (rule 10)', async () => {
    const { id, passes } = await connect('void', ids(5));
    body = () => csv(ids(5));
    await sync(id);
    reset();
    body = () => csv(ids(4));
    await sync(id);
    expect(kit.seams.missing).toHaveLength(1);
    // What the real void leaves behind: the pass is out of the linked set.
    await run(
      kit.env.DB,
      "UPDATE passes SET status = 'voided', sync_error_code = 'RECORD_MISSING' WHERE id = ?",
      [passes.get('r-4') ?? ''],
    );
    reset();
    body = () => csv(ids(4), ' b');
    await sync(id);
    expect(kit.seams.missing).toEqual([]);
    await run(
      kit.env.DB,
      "UPDATE passes SET status = 'active', sync_error_code = NULL WHERE id = ?",
      [passes.get('r-4') ?? ''],
    );
    body = () => csv(ids(4), ' c');
    await sync(id);
    expect(kit.seams.missing).toEqual([{ passId: passes.get('r-4'), mode: 'void' }]);
    const rows = await all<{ status: string }>(
      kit.env.DB,
      'SELECT status FROM passes WHERE connection_id = ?',
      [id],
    );
    expect(rows).toHaveLength(5);
  });

  it('voids a pass with another sync error, and a pass flagged under flag once the policy is void (M1)', async () => {
    const { id, passes } = await connect('void', ids(5));
    body = () => csv(ids(5));
    await sync(id);
    reset();
    await run(kit.env.DB, "UPDATE passes SET sync_error_code = 'RECORD_ERROR' WHERE id = ?", [
      passes.get('r-3') ?? '',
    ]);
    await run(kit.env.DB, "UPDATE passes SET sync_error_code = 'RECORD_MISSING' WHERE id = ?", [
      passes.get('r-4') ?? '',
    ]);
    body = () => csv(ids(3));
    await sync(id);
    expect(kit.seams.missing.map((m) => m.passId).sort()).toEqual(
      [passes.get('r-3'), passes.get('r-4')].sort(),
    );
  });

  it('does not resend a pass already flagged while the policy is flag (M1)', async () => {
    const { id, passes } = await connect('flag', ids(3));
    body = () => csv(ids(3));
    await sync(id);
    await run(kit.env.DB, "UPDATE passes SET sync_error_code = 'RECORD_MISSING' WHERE id = ?", [
      passes.get('r-2') ?? '',
    ]);
    reset();
    body = () => csv(ids(2), ' b');
    await sync(id);
    expect(kit.seams.missing).toEqual([]);
  });
});
