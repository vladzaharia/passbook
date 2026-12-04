import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { first } from '../../platform/db.ts';
import { resetDeps, setDeps } from './deps.ts';
import { getConnection } from './repo.ts';
import { seedConnectionWorkflow } from './runtime-fixtures.ts';
import * as service from './service.ts';
import { putSyncPage, readSyncPage, sweepSyncPages } from './sync-page-store.ts';
import { executeSync, type StepLike, type SyncRunParams } from './sync-runner.ts';
import { type Kit, makeKit, publicResolver } from './test-kit.ts';

let kit: Kit;
beforeEach(async () => {
  kit = await makeKit();
});
afterEach(() => resetDeps());

const scope = () => ({ orgId: kit.org.id, connectionId: 'c1', runId: 'r1', page: 0 });
const keys = async () =>
  (await kit.env.BUCKET.list({ prefix: `uploads/connection-sync/${kit.org.id}/` })).objects;

describe('sync page store', () => {
  it('seals the page and opens it only under its own scope', async () => {
    const changes = [{ ref: 'secret-ref-1', record: { name: 'Ada Lovelace' } }] as never;
    const key = await putSyncPage(kit.sctx, scope(), changes);
    const raw = await (await kit.env.BUCKET.get(key))?.text();
    expect(raw).not.toContain('Ada Lovelace');
    expect(raw).not.toContain('secret-ref-1');
    expect(await readSyncPage(kit.sctx, scope())).toEqual(changes);
    await kit.env.BUCKET.put(
      `uploads/connection-sync/${kit.org.id}/c1/r2/page-0.json`,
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

describe('a sync run', () => {
  it('keeps upstream records out of step state and leaves no page behind', async () => {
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
      runId: 'run-page-state',
      instanceId: 'run-page-state',
    };
    await seedConnectionWorkflow(kit.sctx, params);
    const stored: string[] = [];
    const step: StepLike = {
      do: async (name, fn) => {
        const value = await fn();
        stored.push(JSON.stringify(value ?? null));
        if (name === 'page-0') expect((await keys()).length).toBe(1);
        return value === undefined ? value : JSON.parse(JSON.stringify(value));
      },
      sleep: async () => {},
    };
    await executeSync(kit.sctx, step, params);
    expect(stored.join('')).not.toContain('Zed Marker');
    expect(await keys()).toHaveLength(0);
    const row = await first<{ outcome: string }>(
      kit.env.DB,
      'SELECT outcome FROM connection_runs WHERE id = ?',
      ['run-page-state'],
    );
    expect(row?.outcome).toBeTruthy();
  });
});
