import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { connectors } from '../../connectors/registry.ts';
import { all, first, run } from '../../platform/db.ts';
import { ConflictError } from '../../platform/errors.ts';
import * as actions from './actions.ts';
import { getDeps, resetDeps, setDeps } from './deps.ts';
import { getConnection } from './repo.ts';
import { prepare } from './runtime.ts';
import { inlineStep, seedConnectionWorkflow } from './runtime-fixtures.ts';
import * as schedule from './schedule.ts';
import * as service from './service.ts';
import { executeSync } from './sync-runner.ts';
import { type Kit, linkedPass, makeKit } from './test-kit.ts';
import { resolveHeldVoids } from './void-hold.ts';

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

async function connect(
  onMissing: 'keep' | 'flag' | 'void',
  live: string[],
  voidWhen: { from: string; op: 'in'; values: string[] }[] = [],
  extra: Record<string, unknown> = {},
) {
  const dto = await service.create(kit.sctx, kit.actor, {
    orgId: kit.org.id,
    connectorType: 'csv-url',
    name: 'Sheet',
    config: { url: URL_, idColumn: 'Id' },
    mode: 'poll',
    onMissing,
    voidWhen,
    ...extra,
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

  it('flags with flag and does nothing with keep (rule 2)', async () => {
    const flag = await connect('flag', ids(3));
    body = () => csv(ids(2));
    await sync(flag.id);
    expect(kit.seams.missing).toEqual([{ passId: flag.passes.get('r-2'), mode: 'flag' }]);
    reset();
    const keep = await connect('keep', ids(3, 10));
    body = () => csv(ids(2, 10));
    await sync(keep.id);
    expect(kit.seams.missing).toEqual([]);
    const synced = await first<{ last_synced_at: number | null }>(
      kit.env.DB,
      'SELECT last_synced_at FROM passes WHERE id = ?',
      [keep.passes.get('r-12') ?? ''],
    );
    expect(synced?.last_synced_at).toBeNull(); // keep does no removal work at all (L2)
  });

  it('updates the same pass when a removed row comes back (rule 4)', async () => {
    const { id, passes } = await connect('flag', ids(3));
    body = () => csv(ids(3));
    await sync(id);
    body = () => csv(ids(2));
    await sync(id);
    expect(kit.seams.missing).toEqual([{ passId: passes.get('r-2'), mode: 'flag' }]);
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
    body = () => {
      throw new Error('timeout');
    };
    expect(await sync(id)).toBe(before);
    expect(kit.seams.missing).toEqual([]);
    body = () => csv(ids(4));
    await sync(id);
    expect(kit.seams.missing).toHaveLength(1);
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

  it('holds on the whole count of removals, not the first page of them (L3)', async () => {
    const { id } = await connect('void', ids(300));
    body = () => csv(ids(50));
    await sync(id);
    expect(kit.seams.missing).toEqual([]);
    const hold = await first<{ planned: number }>(
      kit.env.DB,
      'SELECT planned FROM connection_void_holds WHERE connection_id = ?',
      [id],
    );
    expect(hold?.planned).toBe(250);
  });

  it('does not hold again on the same sheet after a discard, but does on a new version (L4)', async () => {
    const { id } = await connect('void', ids(100));
    body = () => csv(ids(40));
    await sync(id);
    await resolveHeldVoids(kit.sctx, kit.actor, id, 'discard');
    expect((await getConnection(kit.env.DB, id))?.cursor).toMatch(/^c1:done::/);
    await sync(id);
    const holds = () =>
      first<{ n: number }>(
        kit.env.DB,
        'SELECT COUNT(*) AS n FROM connection_void_holds WHERE connection_id = ?',
        [id],
      );
    expect((await holds())?.n).toBe(0);
    body = () => csv(ids(40), ' b');
    await sync(id);
    expect((await holds())?.n).toBe(1);
  });

  it('refuses a missing change from a connector that does not declare it (L1)', async () => {
    const { id } = await connect('void', ids(3));
    const def = connectors.get('csv-url');
    const read = def?.capabilities.read as { missingFromSnapshot?: boolean };
    if (!def) throw new Error('csv-url missing');
    vi.spyOn(def, 'listChanges').mockResolvedValue({
      changes: [{ ref: 'r-1', missing: true }],
      cursor: 'x',
      hasMore: false,
    });
    read.missingFromSnapshot = false;
    try {
      await sync(id);
    } finally {
      read.missingFromSnapshot = true;
    }
    expect(kit.seams.missing).toEqual([]);
  });

  it('gives the connector no linked port under keep (L2)', async () => {
    for (const [policy, linked] of [
      ['keep', false],
      ['flag', true],
      ['void', true],
    ] as const) {
      const { id } = await connect(policy, []);
      const row = await getConnection(kit.env.DB, id);
      if (!row) throw new Error('no connection');
      expect(Boolean((await prepare(kit.sctx, row)).cc.linked)).toBe(linked);
    }
  });

  it('flags a large removal under flag without a void hold, even with a void rule (flag + voidWhen)', async () => {
    const { id } = await connect('flag', ids(100), [
      { from: '/Status', op: 'in', values: ['canceled'] },
    ]);
    body = () => csv(ids(40));
    await sync(id);
    expect(kit.seams.missing).toHaveLength(60);
    expect(kit.seams.missing.every((m) => m.mode === 'flag')).toBe(true);
    const holds = await first<{ n: number }>(
      kit.env.DB,
      'SELECT COUNT(*) AS n FROM connection_void_holds WHERE connection_id = ?',
      [id],
    );
    expect(holds?.n).toBe(0);
  });

  it('logs a discard whose cursor did not move because the update did not apply', async () => {
    const { id } = await connect('void', ids(100));
    body = () => csv(ids(40));
    await sync(id);
    await run(
      kit.env.DB,
      `CREATE TRIGGER skip_cursor_move BEFORE UPDATE OF cursor ON connections
       WHEN NEW.cursor LIKE 'c1:done::%' BEGIN SELECT RAISE(IGNORE); END`,
    );
    const warn = vi.spyOn(kit.sctx.log, 'warn');
    await resolveHeldVoids(kit.sctx, kit.actor, id, 'discard');
    expect(warn).toHaveBeenCalledWith(
      'connection.void_hold_cursor_not_moved',
      expect.objectContaining({ code: 'STALE_GENERATION' }),
    );
  });

  it('keeps the no-match verdict when auto-create halts part-way through the first rows page (R1)', async () => {
    const { id, passes } = await connect('flag', ids(3), [], {
      autoCreate: true,
      defaultTemplateId: kit.templateId,
    });
    const real = getDeps().createPassFromConnection;
    let calls = 0;
    setDeps({
      createPassFromConnection: async (ctx, input) => {
        if (++calls > 1) throw new ConflictError('Blocked.', 'TEMPLATE_RELEASE_REQUIRED');
        return real(ctx, input);
      },
    });
    body = () => csv(['Q0', 'Q1', 'Q2', 'Q3']);
    await sync(id);
    expect(kit.seams.created.length).toBeGreaterThan(0);
    // what the pass service would have created before the halt
    for (const c of kit.seams.created) await linkedPass(kit, id, c.externalRef);
    setDeps({ createPassFromConnection: real });
    reset();
    await sync(id);
    expect(kit.seams.missing).toEqual([]);
    const live = await all<{ id: string }>(
      kit.env.DB,
      "SELECT id FROM passes WHERE connection_id = ? AND status = 'active'",
      [id],
    );
    expect(live.map((r) => r.id)).toEqual(expect.arrayContaining([...passes.values()]));
  });

  it('stays paused on a second version of a wrong sheet until the ID column is edited (N2)', async () => {
    const { id, passes } = await connect('flag', ids(5), [], {
      autoCreate: true,
      defaultTemplateId: kit.templateId,
    });
    const made = new Map<string, string>();
    const adopt = async () => {
      for (const c of kit.seams.created)
        made.set(c.externalRef, (await linkedPass(kit, id, c.externalRef)).id);
      reset();
    };
    body = () => csv(['Q0', 'Q1']);
    await sync(id);
    await adopt();
    body = () => csv(['Q0', 'Q1', 'Q2']);
    await sync(id);
    await adopt();
    expect([...made.keys()].sort()).toEqual(['Q0', 'Q1', 'Q2']);
    expect(kit.seams.missing).toEqual([]);
    body = () =>
      new Response(
        `Key,Name\n${ids(3)
          .map((r) => `${r},n`)
          .join('\n')}`,
      );
    await service.update(kit.sctx, kit.actor, id, {
      config: { url: URL_, idColumn: 'Key' },
    } as never);
    await sync(id);
    expect(kit.seams.missing.map((m) => m.passId).sort()).toEqual(
      [passes.get('r-3'), passes.get('r-4'), ...made.values()].sort(),
    );
  });

  it('returns a sample from Test on a saved connection under flag and void', async () => {
    for (const policy of ['void', 'flag'] as const) {
      const { id } = await connect(policy, ids(3));
      body = () => csv(ids(3));
      const result = await actions.test(kit.sctx, kit.actor, id);
      expect(result.ok).toBe(true);
      expect(result.sample?.length ?? 0).toBeGreaterThan(0);
    }
  });
});
