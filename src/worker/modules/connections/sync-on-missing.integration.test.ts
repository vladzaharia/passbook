import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { first, run } from '../../platform/db.ts';
import * as actions from './actions.ts';
import { resetDeps, setDeps } from './deps.ts';
import { applyIncoming } from './records.ts';
import { getConnection } from './repo.ts';
import { inlineStep, seedConnectionWorkflow } from './runtime-fixtures.ts';
import * as schedule from './schedule.ts';
import * as service from './service.ts';
import { executeSync } from './sync-runner.ts';
import { type Kit, linkedPass, makeKit } from './test-kit.ts';

let kit: Kit;
afterEach(() => {
  vi.restoreAllMocks();
  resetDeps();
});
beforeEach(async () => {
  kit = await makeKit();
  vi.spyOn(actions, 'syncNow').mockResolvedValue({ runId: 'applied-run' } as never);
  vi.spyOn(schedule, 'startSync').mockResolvedValue({ runId: 'r', workflowInstanceId: 'r' });
  setDeps({
    fetchImpl: async () =>
      new Response(JSON.stringify({ items: [{ id: 'm-1', name: 'One' }] }), {
        headers: { 'content-type': 'application/json' },
      }),
  });
});

const NOTE = 'ON_MISSING_UNSUPPORTED: Removals are not checked for this list.';
const base = { baseUrl: 'https://api.example.com/v1' };

/** An old row: saved as void while the list had a deleted flag the config no longer carries. */
async function oldVoidRow() {
  const dto = await service.create(kit.sctx, kit.actor, {
    orgId: kit.org.id,
    connectorType: 'http-json',
    name: 'Members',
    config: { ...base, list: { path: '/members', deletedPointer: '/gone' } },
    mode: 'poll',
    onMissing: 'void',
    mapping: { memberName: { from: '/name' } },
  } as never);
  await run(kit.env.DB, 'UPDATE connections SET config = ? WHERE id = ?', [
    JSON.stringify({ ...base, list: { path: '/members', listing: 'feed' } }),
    dto.id,
  ]);
  return dto.id;
}

describe('an old row whose removal policy cannot work', () => {
  it('keeps a pass whose refresh finds nothing', async () => {
    const id = await oldVoidRow();
    const pass = await linkedPass(kit, id, 'm-1');
    const conn = await getConnection(kit.env.DB, id);
    if (!conn) throw new Error('Missing connection');
    expect(conn.onMissing).toBe('void');
    await applyIncoming(
      kit.sctx,
      conn,
      'm-1',
      { kind: 'missing' },
      {
        generation: conn.generation,
        credentialKeysetCommitment: kit.credentialKeysetCommitment,
        cause: 'connection',
        intervalMs: 60_000,
      },
    );
    expect(kit.seams.missing).toEqual([]);
    const row = await first<{ status: string }>(
      kit.env.DB,
      'SELECT status FROM passes WHERE id = ?',
      [pass.id],
    );
    expect(row?.status).toBe('active');
  });

  it('syncs and carries the note once on the run', async () => {
    const id = await oldVoidRow();
    const conn = await getConnection(kit.env.DB, id);
    const params = {
      connectionId: id,
      orgId: kit.org.id,
      generation: conn?.generation ?? 1,
      credentialKeysetCommitment: kit.credentialKeysetCommitment,
      trigger: 'admin' as const,
      runId: 'on-missing-run',
      instanceId: 'on-missing-run',
    };
    await seedConnectionWorkflow(kit.sctx, params);
    await executeSync(kit.sctx, inlineStep(), params);
    const run_ = await first<{ error_detail: string | null }>(
      kit.env.DB,
      'SELECT error_detail FROM connection_runs WHERE id = ?',
      ['on-missing-run'],
    );
    expect(run_?.error_detail?.split(NOTE)).toHaveLength(2);
  });

  it('syncs a hybrid row with its stored policy and no note', async () => {
    const dto = await service.create(kit.sctx, kit.actor, {
      orgId: kit.org.id,
      connectorType: 'http-json',
      name: 'Hybrid',
      config: { ...base, list: { path: '/members' } },
      mode: 'hybrid',
      onMissing: 'void',
      mapping: { memberName: { from: '/name' } },
    } as never);
    const conn = await getConnection(kit.env.DB, dto.id);
    expect(conn?.onMissing).toBe('void');
    const params = {
      connectionId: dto.id,
      orgId: kit.org.id,
      generation: conn?.generation ?? 1,
      credentialKeysetCommitment: kit.credentialKeysetCommitment,
      trigger: 'admin' as const,
      runId: 'hybrid-run',
      instanceId: 'hybrid-run',
    };
    await seedConnectionWorkflow(kit.sctx, params);
    await executeSync(kit.sctx, inlineStep(), params);
    const run_ = await first<{ error_detail: string | null }>(
      kit.env.DB,
      'SELECT error_detail FROM connection_runs WHERE id = ?',
      ['hybrid-run'],
    );
    expect(run_?.error_detail ?? '').not.toContain('ON_MISSING_UNSUPPORTED');
  });
});
