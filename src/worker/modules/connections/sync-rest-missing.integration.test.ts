import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decodeCursor } from '../../connectors/http-json/cursor.ts';
import { all, first, run } from '../../platform/db.ts';
import * as actions from './actions.ts';
import { resetDeps, setDeps } from './deps.ts';
import { getConnection } from './repo.ts';
import { prepare } from './runtime.ts';
import { inlineStep, seedConnectionWorkflow } from './runtime-fixtures.ts';
import * as schedule from './schedule.ts';
import * as service from './service.ts';
import { executeSync } from './sync-runner.ts';
import { type Kit, linkedPass, makeKit } from './test-kit.ts';
import { resolveHeldVoids } from './void-hold.ts';

let kit: Kit;
/** What the API lists: pages of `size` records, or `fail` for the request that has to break. */
let listed: string[];
let size = 1000;
let fail: ((page: number) => boolean) | null = null;
/** The per-record GET: set to answer something other than a record. */
let detail: ((ref: string) => Response) | null = null;
/** Upstream names that differ from the id. */
let names: Record<string, string> = {};
afterEach(() => {
  vi.restoreAllMocks();
  resetDeps();
  fail = null;
  detail = null;
  names = {};
  size = 1000;
});
beforeEach(async () => {
  kit = await makeKit();
  kit.seams.changed = false;
  vi.spyOn(actions, 'syncNow').mockResolvedValue({ runId: 'applied-run' } as never);
  vi.spyOn(schedule, 'startSync').mockResolvedValue({ runId: 'r', workflowInstanceId: 'r' });
  setDeps({
    fetchImpl: async (input) => {
      const url = new URL(String(input));
      if (detail && url.pathname !== '/v1/members')
        return detail(url.pathname.split('/').pop() ?? '');
      const page = Number(url.searchParams.get('page') ?? '1');
      if (fail?.(page)) return new Response('down', { status: 500 });
      const items = listed
        .slice((page - 1) * size, page * size)
        .map((id) => ({ id, name: names[id] ?? id, email: `e-${id}` }));
      return Response.json({ items }, { headers: { 'content-type': 'application/json' } });
    },
  });
});

const base = { baseUrl: 'https://api.example.com/v1' };
const ids = (n: number, from = 0) => Array.from({ length: n }, (_, i) => `m-${from + i}`);
const listConfig = (extra: Record<string, unknown> = {}) => ({
  ...base,
  list: { path: '/members', pagination: { style: 'page' }, ...extra },
});

async function connect(
  onMissing: 'keep' | 'flag' | 'void',
  live: string[],
  config: Record<string, unknown> = listConfig(),
) {
  const dto = await service.create(kit.sctx, kit.actor, {
    orgId: kit.org.id,
    connectorType: 'http-json',
    name: 'Members',
    config,
    mode: 'poll',
    onMissing,
    mapping: { memberName: { from: '/name' } },
  } as never);
  const passes = new Map<string, string>();
  for (const ref of live) passes.set(ref, (await linkedPass(kit, dto.id, ref)).id);
  return { id: dto.id, passes };
}

let n = 0;
/** One run of the sync, a minute after the last. */
async function sync(connectionId: string, data?: string[]): Promise<string | null> {
  if (data) listed = data;
  kit.clock.advance(60_000);
  const conn = await getConnection(kit.env.DB, connectionId);
  const runId = `rest-run-${++n}`;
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
const state = async (id: string) =>
  decodeCursor((await getConnection(kit.env.DB, id))?.cursor ?? null).state;
const missingIds = (passes: Map<string, string>) =>
  kit.seams.missing.map((m) => [...passes].find(([, p]) => p === m.passId)?.[0]).sort();
const syncedAt = async (passId: string) =>
  (
    await first<{ t: number | null }>(
      kit.env.DB,
      'SELECT last_synced_at AS t FROM passes WHERE id = ?',
      [passId],
    )
  )?.t;

describe('http-json removals through the sync engine', () => {
  it('rule 6: accepts void on a full list and still refuses feed and incremental lists', async () => {
    await connect('void', []);
    for (const extra of [{ listing: 'feed' }, { incremental: { param: 'since', field: '/at' } }]) {
      await expect(connect('void', [], listConfig(extra))).rejects.toMatchObject({
        code: 'ON_MISSING_UNSUPPORTED',
      });
    }
  });

  it('rule 7: voids a record absent from two complete passes in a row, and not after one', async () => {
    const { id, passes } = await connect('void', ids(3));
    await sync(id, ids(3));
    await sync(id, ids(2));
    expect(kit.seams.missing).toEqual([]);
    await sync(id, ids(2));
    expect(kit.seams.missing).toEqual([{ passId: passes.get('m-2'), mode: 'void' }]);
  });

  it('rule 8: a record absent once and back in the next pass is never touched', async () => {
    const { id } = await connect('void', ids(3));
    await sync(id, ids(3));
    await sync(id, ids(2));
    await sync(id, ids(3));
    await sync(id, ids(3));
    expect(kit.seams.missing).toEqual([]);
  });

  it('rule 11: an error on page 2 keeps the cursor and its start, and the resumed pass removes', async () => {
    size = 2;
    const { id, passes } = await connect('void', ids(5));
    await sync(id, ids(5));
    await sync(id, ids(4));
    expect(kit.seams.missing).toEqual([]);
    fail = (page) => page === 2;
    await sync(id, ids(4));
    const mid = await state(id);
    expect(mid.p).toMatchObject({ n: 2 });
    expect(mid.f).toBeTypeOf('number');
    expect(kit.seams.missing).toEqual([]);
    fail = null;
    await sync(id, ids(4));
    expect(missingIds(passes)).toEqual(['m-4']);
    expect((await state(id)).x).toBeUndefined();
  });

  it('rule 14: holds 60 of 100 on the first removals page, and a discard ends that phase', async () => {
    const { id } = await connect('void', ids(100));
    await sync(id, ids(100));
    await sync(id, ids(40));
    await sync(id, ids(40));
    expect(kit.seams.missing).toEqual([]);
    const hold = await first<{ planned: number; live: number }>(
      kit.env.DB,
      'SELECT planned, live FROM connection_void_holds WHERE connection_id = ?',
      [id],
    );
    expect(hold).toMatchObject({ planned: 60, live: 100 });
    const held = await state(id);
    expect(held.x).toBe('');
    await resolveHeldVoids(kit.sctx, kit.actor, id, 'discard');
    expect(await state(id)).toEqual({ p: null, g: held.g });
    expect(kit.seams.missing).toEqual([]);
  });

  it('rule 15: a config edit mid-pass resets the marks; two new complete passes are needed', async () => {
    const { id, passes } = await connect('void', ids(3), listConfig({ maxPages: 1 }));
    size = 2;
    await sync(id, ids(2));
    const cut = await state(id);
    expect(cut.f).toBeTypeOf('number');
    await service.update(kit.sctx, kit.actor, id, {
      config: listConfig({ maxPages: 1, query: [{ name: 'q', value: '1' }] }),
    } as never);
    expect(await state(id)).toEqual({ p: null });
    size = 1000;
    await service.update(kit.sctx, kit.actor, id, { config: listConfig() } as never);
    await sync(id, ids(2));
    expect(kit.seams.missing).toEqual([]);
    expect((await state(id)).g).toBeTypeOf('number');
    await sync(id, ids(2));
    expect(kit.seams.missing).toEqual([{ passId: passes.get('m-2'), mode: 'void' }]);
  });

  it('rule 16: a listed record whose own fetch is refused is in error, not reported missing, while an unlisted one is', async () => {
    const config = { ...listConfig({ recordPointer: '/record' }), recordPath: '/members/{ref}' };
    const { id, passes } = await connect('void', ids(4), config);
    detail = (ref) =>
      ref === 'm-2'
        ? Response.json('not a record', { headers: { 'content-type': 'application/json' } })
        : Response.json({ record: { id: ref, name: ref } });
    for (let i = 0; i < 3; i++) await sync(id, ids(3));
    expect([...new Set(missingIds(passes))]).toEqual(['m-3']);
    const rows = await all<{ code: string | null }>(
      kit.env.DB,
      'SELECT sync_error_code AS code FROM passes WHERE id = ?',
      [passes.get('m-2') ?? ''],
    );
    expect(rows[0]?.code).toBe('RECORD_INVALID');
    expect(await syncedAt(passes.get('m-2') ?? '')).toBeNull();
    expect(await syncedAt(passes.get('m-0') ?? '')).not.toBeNull();
  });

  it('a guard-refused pass does not become the reference: a record missed once after it is not removed', async () => {
    const { id, passes } = await connect('void', ids(5));
    await sync(id, ids(5));
    await sync(id, ids(5));
    const reference = (await state(id)).g;
    await sync(id, []);
    expect((await state(id)).g).toBe(reference);
    await sync(id, ids(4));
    expect(kit.seams.missing).toEqual([]);
    await sync(id, ids(4));
    expect(missingIds(passes)).toEqual(['m-4']);
  });

  it('a wrong record ID with the passes it creates does not remove the originals; editing the ID ends the pause', async () => {
    const wrong = listConfig({ idPointer: '/email' });
    const { id, passes } = await connect('void', ids(3), wrong);
    const duplicates = async () => {
      for (const ref of ids(3).map((r) => `e-${r}`)) {
        const dup = await linkedPass(kit, id, ref);
        await run(kit.env.DB, 'UPDATE passes SET last_synced_at = ? WHERE id = ?', [
          kit.clock.now(),
          dup.id,
        ]);
      }
    };
    await sync(id, ids(3));
    await duplicates();
    for (let i = 0; i < 3; i++) await sync(id, ids(3));
    expect(kit.seams.missing).toEqual([]);
    expect((await state(id)).z).toBe(1);
    await service.update(kit.sctx, kit.actor, id, { config: listConfig() } as never);
    expect((await state(id)).z).toBeUndefined();
    await sync(id, ids(2));
    await sync(id, ids(2));
    expect(kit.seams.missing.map((m) => m.passId)).toContain(passes.get('m-2'));
  });

  it('a pass flagged missing that is listed again is unflagged and stays active', async () => {
    const { id, passes } = await connect('flag', ids(3));
    await sync(id, ids(3));
    const pass = passes.get('m-2') ?? '';
    await run(kit.env.DB, "UPDATE passes SET sync_error_code = 'RECORD_MISSING' WHERE id = ?", [
      pass,
    ]);
    await sync(id, ids(3));
    const row = await first<{ code: string | null; status: string }>(
      kit.env.DB,
      'SELECT sync_error_code AS code, status FROM passes WHERE id = ?',
      [pass],
    );
    expect(row).toEqual({ code: null, status: 'active' });
  });

  it('rule 17: a pass bound after the previous pass started is not reported missing', async () => {
    const { id, passes } = await connect('void', ids(3));
    await sync(id, ids(3));
    await sync(id, ids(2));
    kit.clock.advance(120_000);
    const late = await linkedPass(kit, id, 'm-9');
    await sync(id, ids(2));
    expect(kit.seams.missing.map((m) => m.passId)).toEqual([passes.get('m-2')]);
    expect(kit.seams.missing.map((m) => m.passId)).not.toContain(late.id);
  });

  it('rule 18: an unchanged listed record still stamps last_synced_at (the design depends on it)', async () => {
    const { id, passes } = await connect('void', ids(2));
    const pass = passes.get('m-0') ?? '';
    expect(await syncedAt(pass)).toBeNull();
    await sync(id, ids(2));
    expect(kit.seams.applied.length).toBeGreaterThan(0);
    expect(kit.seams.changed).toBe(false);
    const first_ = await syncedAt(pass);
    expect(first_).toBe(kit.clock.now());
    await sync(id, ids(2));
    expect(await syncedAt(pass)).toBe(kit.clock.now());
  });

  it('rule 20: keep has no port and no removals phase; flag does not emit a flagged pass again', async () => {
    const keep = await connect('keep', ids(2));
    const row = await getConnection(kit.env.DB, keep.id);
    if (!row) throw new Error('no connection');
    expect((await prepare(kit.sctx, row)).cc.linked).toBeUndefined();
    await sync(keep.id, ids(2));
    expect(await state(keep.id)).toEqual({ p: null });

    const flag = await connect('flag', ids(3));
    await sync(flag.id, ids(3));
    await sync(flag.id, ids(2));
    await sync(flag.id, ids(2));
    expect(kit.seams.missing).toEqual([{ passId: flag.passes.get('m-2'), mode: 'flag' }]);
    await run(kit.env.DB, "UPDATE passes SET sync_error_code = 'RECORD_MISSING' WHERE id = ?", [
      flag.passes.get('m-2') ?? '',
    ]);
    kit.seams.missing.length = 0;
    await sync(flag.id, ids(2));
    expect(kit.seams.missing).toEqual([]);
    const rows = await all<{ n: number }>(
      kit.env.DB,
      'SELECT COUNT(*) AS n FROM passes WHERE connection_id = ?',
      [flag.id],
    );
    expect(rows[0]?.n).toBe(3);
  });

  const holdRows = (id: string) =>
    all<{ confirmed_until: number | null }>(
      kit.env.DB,
      'SELECT confirmed_until FROM connection_void_holds WHERE connection_id = ?',
      [id],
    );
  const holdAudits = async (id: string) =>
    (
      await first<{ n: number }>(
        kit.env.DB,
        "SELECT COUNT(*) AS n FROM audit_log WHERE target_id = ? AND action = 'connection.void_hold'",
        [id],
      )
    )?.n;
  /** 100 live, then two passes of 40 listed: the removals of the third are held. */
  async function held() {
    const made = await connect('void', ids(100));
    await sync(made.id, ids(100));
    await sync(made.id, ids(40));
    await sync(made.id, ids(40));
    expect(await holdRows(made.id)).toHaveLength(1);
    expect(kit.seams.missing).toEqual([]);
    return made;
  }

  it('rule 21a: records listed again while a hold waited are not voided by a late confirm', async () => {
    const { id } = await held();
    await resolveHeldVoids(kit.sctx, kit.actor, id, 'confirm');
    await sync(id, ids(100));
    expect(kit.seams.missing).toEqual([]);
    expect((await holdRows(id)).every((r) => r.confirmed_until !== null)).toBe(true);
  });

  it('rule 21b: a held connection past the window applies an updated record and the hold stands', async () => {
    const { id, passes } = await held();
    kit.seams.applied.length = 0;
    names['m-0'] = 'Renamed';
    await sync(id, ids(40));
    const hit = kit.seams.applied.filter((a) => a.passId === passes.get('m-0'));
    expect(JSON.stringify(hit)).toContain('Renamed');
    expect(kit.seams.missing).toEqual([]);
    const rows = await holdRows(id);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.confirmed_until).toBeNull();
    expect(await holdAudits(id)).toBe(1);
  });

  it('rule 21c: a removals phase of more than one page completes in one run', async () => {
    const { id } = await connect('flag', ids(250));
    await sync(id, ids(250));
    await sync(id, ids(1));
    expect(kit.seams.missing).toEqual([]);
    await sync(id, ids(1));
    expect(kit.seams.missing).toHaveLength(249);
    expect((await state(id)).x).toBeUndefined();
  });

  it('rule 21d: removals run in the run that finished a slow listing, however long its last page took', async () => {
    const config = { ...listConfig({ recordPointer: '/record' }), recordPath: '/members/{ref}' };
    const { id, passes } = await connect('void', ids(3), config);
    const info = vi.spyOn(kit.sctx.log, 'info');
    let slow = false;
    detail = (ref) => {
      if (slow) kit.clock.advance(10 * 60_000);
      return Response.json({ record: { id: ref, name: ref } });
    };
    await sync(id, ids(2));
    expect(kit.seams.missing).toEqual([]);
    slow = true;
    await sync(id, ids(2));
    expect(missingIds(passes)).toEqual(['m-2']);
    expect(info.mock.calls.map((c) => c[0])).not.toContain('connector.rest.removals_relist');
  });
});
