import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { first } from '../../platform/db.ts';
import { resetDeps, setDeps } from './deps.ts';
import { getConnection } from './repo.ts';
import { seedConnectionWorkflow } from './runtime-fixtures.ts';
import * as service from './service.ts';
import { pageScope } from './sync-page.ts';
import { putSyncPage, readSyncPage, sweepSyncPages } from './sync-page-store.ts';
import { executeSync, type StepLike, type SyncRunParams } from './sync-runner.ts';
import { type Kit, makeKit, publicResolver } from './test-kit.ts';

let kit: Kit;
beforeEach(async () => {
  kit = await makeKit();
});
afterEach(() => resetDeps());

const scope = () => ({
  orgId: kit.org.id,
  connectionId: 'c1',
  runId: 'r1',
  instanceId: 'i1',
  page: 0,
});
const keys = async () =>
  (await kit.env.BUCKET.list({ prefix: `uploads/connection-sync/${kit.org.id}/` })).objects;

describe('sync page store', () => {
  it('keys hand-off instances apart by chain seq', () => {
    const base = { orgId: 'o', connectionId: 'c1', runId: 'r1', instanceId: 'r1' };
    const a = pageScope({ ...base, chain: { seq: 1 } }, 0);
    const b = pageScope({ ...base, chain: { seq: 2 } }, 0);
    expect(a.instanceId).not.toBe(b.instanceId);
  });

  it('seals the page and opens it only under its own scope', async () => {
    const changes = [{ ref: 'secret-ref-1', record: { name: 'Ada Lovelace' } }] as never;
    const key = await putSyncPage(kit.sctx, scope(), changes);
    const raw = await (await kit.env.BUCKET.get(key))?.text();
    expect(raw).not.toContain('Ada Lovelace');
    expect(raw).not.toContain('secret-ref-1');
    expect(await readSyncPage(kit.sctx, scope())).toEqual(changes);
    await kit.env.BUCKET.put(
      `uploads/connection-sync/${kit.org.id}/c1/r2/i1/page-0.json`,
      raw as string,
    );
    await expect(readSyncPage(kit.sctx, { ...scope(), runId: 'r2' })).rejects.toThrow();
  });

  it('a retried fetch overwrites the same object', async () => {
    await putSyncPage(kit.sctx, scope(), [{ ref: 'a' }]);
    await putSyncPage(kit.sctx, scope(), [{ ref: 'b' }]);
    expect(await keys()).toHaveLength(1);
    expect(await readSyncPage(kit.sctx, scope())).toEqual([{ ref: 'b' }]);
  });

  it('sweeps objects older than the cutoff only', async () => {
    await putSyncPage(kit.sctx, scope(), [{ ref: 'a' }]);
    await sweepSyncPages(kit.sctx, 0);
    expect(await keys()).toHaveLength(1);
    expect(await sweepSyncPages(kit.sctx, Date.now() + 60_000)).toBeGreaterThanOrEqual(1);
    expect(await keys()).toHaveLength(0);
  });
});

type Hook = (name: string, value: unknown) => Promise<unknown> | unknown;

async function setupRun(runId: string) {
  setDeps({
    resolver: publicResolver,
    fetchImpl: async () =>
      new Response(JSON.stringify({ items: [{ id: 'r1', name: 'Zed Marker' }] }), {
        headers: { 'content-type': 'application/json' },
      }),
  });
  const dto = await service.create(kit.sctx, kit.actor, {
    orgId: kit.org.id,
    connectorType: 'http-json',
    name: 'REST',
    mode: 'poll',
    config: {
      baseUrl: 'https://api.example.com/v1',
      list: { path: '/m', maxPages: 1, pagination: { style: 'offset', size: 2 } },
    },
  } as never);
  const conn = await getConnection(kit.env.DB, dto.id);
  const params: SyncRunParams = {
    connectionId: dto.id,
    orgId: kit.org.id,
    generation: conn?.generation ?? 1,
    credentialKeysetCommitment: kit.credentialKeysetCommitment,
    trigger: 'schedule',
    runId,
    instanceId: runId,
  };
  await seedConnectionWorkflow(kit.sctx, params);
  const stored: string[] = [];
  const names: string[] = [];
  const stepWith = (hook?: Hook): StepLike => ({
    do: async (name, fn) => {
      names.push(name);
      let value: unknown = await fn();
      stored.push(JSON.stringify(value ?? null));
      if (hook) value = (await hook(name, value)) ?? value;
      return value === undefined ? value : JSON.parse(JSON.stringify(value));
    },
    sleep: async () => {},
  });
  const runRow = () =>
    first<{ outcome: string; records_seen: number | null; error_code: string | null }>(
      kit.env.DB,
      'SELECT outcome, records_seen, error_code FROM connection_runs WHERE id = ?',
      [runId],
    );
  return { params, stored, names, stepWith, runRow };
}

describe('a sync run', () => {
  it('keeps upstream records out of step state, applies the page and leaves none behind', async () => {
    const t = await setupRun('run-page-state');
    const step = t.stepWith(async (name) => {
      if (name === 'page-0') expect((await keys()).length).toBe(1);
    });
    await executeSync(kit.sctx, step, t.params);
    expect(t.stored.join('')).not.toContain('Zed Marker');
    expect(await keys()).toHaveLength(0);
    const row = await t.runRow();
    expect(row?.outcome).toBe('unchanged');
    expect(row?.error_code).toBeNull();
    expect(row?.records_seen).toBe(1);
  });

  it('fails INTERNAL and moves no cursor when the page object is missing', async () => {
    const t = await setupRun('run-page-missing');
    const step = t.stepWith(async (name) => {
      if (name === 'page-0') await kit.env.BUCKET.delete((await keys())[0]?.key as string);
    });
    await executeSync(kit.sctx, step, t.params);
    const row = await t.runRow();
    expect(row?.outcome).toBe('error');
    expect(row?.error_code).toBe('INTERNAL');
    expect(t.names).not.toContain('page-0-cursor');
  });

  it('drops the page after a halted slice', async () => {
    const t = await setupRun('run-page-halted');
    const step = t.stepWith((name, value) =>
      name === 'page-0-apply-0'
        ? {
            ...(value as object),
            failure: { code: 'INTERNAL', httpStatus: null, retryAfterMs: null },
          }
        : undefined,
    );
    await executeSync(kit.sctx, step, t.params);
    expect(await keys()).toHaveLength(0);
    expect(t.names).toContain('page-0-drop');
    expect(t.names).not.toContain('page-0-cursor');
  });

  it('stops as stale on a page step cached in the old shape', async () => {
    const t = await setupRun('run-page-old');
    const step = t.stepWith((name) =>
      name === 'page-0' ? { ok: true, changes: [], cursor: null, hasMore: false } : undefined,
    );
    await executeSync(kit.sctx, step, t.params);
    expect(t.names).not.toContain('page-0-apply-0');
    expect(t.names).not.toContain('page-0-cursor');
    expect((await t.runRow())?.outcome).toBe('skipped');
  });
});
