import { beforeAll, describe, expect, it, vi } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/index.ts';
import type { CatalogPublishStatus } from '../../../shared/contracts/catalog-publish.ts';
import { raises } from '../../../shared/entitlement-impact.ts';
import { createApp } from '../../app.ts';
import type { Actor } from '../../platform/actor.ts';
import { all, first, run } from '../../platform/db.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { startDueHolds } from './catalog-hold-due.ts';
import { patchDraftRows } from './repo-catalog-draft.ts';

// A hook that runs once inside the impact read, between the publish's read of the draft and its write.
const between = vi.hoisted(() => ({ fn: null as null | (() => Promise<void>) }));
vi.mock('../orgs/presets-service.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('../orgs/presets-service.ts')>();
  return {
    ...real,
    loadPresetValues: async (...args: Parameters<typeof real.loadPresetValues>) => {
      const hook = between.fn;
      between.fn = null;
      await hook?.();
      return real.loadPresetValues(...args);
    },
  };
});

const fake = fakeAuth();
const BASE = '/api/v1/platform/catalog/versions';
let rk: RetentionKit;
let app: ReturnType<typeof createApp>;
let root: Record<string, string>;
let userId = '';

beforeAll(async () => {
  rk = await retentionKit();
  rk.kit.clock.set(Date.now());
  fake.bindSessions(rk.kit.env.DB, rk.kit.clock);
  fake.bindApiKeys(rk.kit.env, rk.kit.clock);
  app = createApp({ stores: fake.stores, clock: rk.kit.clock });
  const user = await rk.platform();
  userId = user.userId;
  root = fake.session({
    userId: user.userId,
    roles: ['admin', 'user'],
    authTime: rk.kit.clock.now(),
  });
}, 30_000);

const call = (method: string, path: string, headers: Record<string, string>, body?: unknown) =>
  app.request(
    path,
    {
      method,
      headers: {
        ...headers,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    rk.kit.env,
  );

const read = async (version: number) => {
  const res = await call('GET', `${BASE}/${version}`, root);
  return (await res.json()) as { etag?: string } & Record<string, unknown>;
};

/** Saves one starter limit through the route, as the editor does. */
async function save(version: number, templates: number) {
  const res = await call('GET', `${BASE}/${version}`, root);
  return call(
    'PATCH',
    `${BASE}/${version}`,
    { ...root, 'if-match': res.headers.get('etag') ?? '' },
    { planValues: { starter: { templates } } },
  );
}

const publish = (version: number) =>
  call('POST', `${BASE}/${version}/publish`, root, { movePrices: 'none', noticeDays: 0 });
const count = async (table: string, version: number) =>
  (
    await first<{ n: number }>(
      rk.kit.env.DB,
      `SELECT count(*) AS n FROM ${table} WHERE version = ?`,
      [version],
    )
  )?.n;
const codeOf = async (res: Response) => ((await res.json()) as { code: string }).code;

let version = 0;

describe('catalog publish hold races and kinds', () => {
  beforeAll(async () => {
    const made = await call('POST', BASE, root);
    version = ((await made.json()) as { version: number }).version;
  });

  it('starts a publish with no raise at once, without a hold row', async () => {
    const res = await save(version, 0);
    expect(res.status).toBe(200);
    const impact = await call('GET', `${BASE}/${version}/impact`, root);
    const body = (await impact.json()) as { raises: number; changes: { kind: string }[] };
    expect(body.raises).toBe(0);
    expect(body.changes.length).toBeGreaterThan(0);
    const pub = await publish(version);
    expect(pub.status).toBe(202);
    expect(((await pub.json()) as CatalogPublishStatus).status).toBe('running');
    expect(await count('catalog_publish_holds', version)).toBe(0);
    expect(await count('catalog_publish_runs', version)).toBe(1);
  });

  it('refuses a publish whose draft was saved between the impact and the write', async () => {
    const made = await call('POST', BASE, root);
    const v = ((await made.json()) as { version: number }).version;
    expect((await save(v, 0)).status).toBe(200);
    between.fn = async () => {
      expect((await save(v, 50)).status).toBe(200);
    };
    const res = await publish(v);
    expect(res.status).toBe(409);
    expect(await codeOf(res)).toBe('CATALOG_VERSION_CONFLICT');
    expect(await count('catalog_publish_runs', v)).toBe(0);
    expect((await read(v)).status).toBe('draft');
  });

  it('refuses a hold whose draft was saved between the impact and the write', async () => {
    const v = version + 1;
    await run(rk.kit.env.DB, 'DELETE FROM catalog_publish_holds WHERE version = ?', [v]);
    expect((await save(v, 60)).status).toBe(200);
    between.fn = async () => {
      expect((await save(v, 61)).status).toBe(200);
    };
    const res = await publish(v);
    expect(res.status).toBe(409);
    expect(await codeOf(res)).toBe('CATALOG_VERSION_CONFLICT');
    expect(await count('catalog_publish_holds', v)).toBe(0);
  });

  it('refuses a save that passed the open-hold read before the hold landed', async () => {
    const v = version + 1;
    expect((await publish(v)).status).toBe(202);
    const row = await first<{ doc_json: string }>(
      rk.kit.env.DB,
      'SELECT doc_json FROM catalog_versions WHERE version = ?',
      [v],
    );
    const principal = {
      kind: 'platform',
      userId,
      sessionIdHash: await sha256Hex((root.cookie ?? '').split('=')[1] ?? ''),
    } as const;
    const lost = patchDraftRows(
      createServiceContext(rk.kit.env, { clock: rk.kit.clock }),
      { principal, checks: [] } as unknown as Actor,
      v,
      row?.doc_json ?? '',
      { plans: { starter: { name: 'Late' } } },
      {} as never,
    );
    await expect(lost).rejects.toMatchObject({ code: 'CATALOG_PUBLISH_HELD' });
  });

  it('does not start a hold whose draft changed after it was written', async () => {
    const v = version + 1;
    await run(
      rk.kit.env.DB,
      "UPDATE catalog_versions SET doc_json = json_set(doc_json, '$.rev', 99) WHERE version = ?",
      [v],
    );
    await run(rk.kit.env.DB, 'UPDATE catalog_publish_holds SET scheduled_for = ?', [
      rk.kit.clock.now(),
    ]);
    await startDueHolds(jobCtxOf(rk.kit));
    const runs = await all<{ id: string }>(
      rk.kit.env.DB,
      'SELECT id FROM catalog_publish_runs WHERE version = ?',
      [v],
    );
    expect(runs).toHaveLength(0);
  });

  it('cancels a due hold whose raises grew while it waited, and mails the admins', async () => {
    const v = version + 1;
    const sent = rk.mail.length;
    await run(rk.kit.env.DB, "UPDATE catalog_publish_holds SET raises = '[]' WHERE version = ?", [
      v,
    ]);
    await startDueHolds(jobCtxOf(rk.kit));
    const hold = await first<{ cancelled_at: number | null }>(
      rk.kit.env.DB,
      'SELECT cancelled_at FROM catalog_publish_holds WHERE version = ?',
      [v],
    );
    expect(hold?.cancelled_at).not.toBeNull();
    expect(await count('catalog_publish_runs', v)).toBe(0);
    expect(rk.mail.length).toBeGreaterThan(sent);
  });

  it('counts a changed gate as a raise', () => {
    expect(raises({ kind: 'changed' })).toBe(true);
    expect(raises({ kind: 'up' })).toBe(true);
    expect(raises({ kind: 'off' })).toBe(false);
    expect(raises({ kind: 'down' })).toBe(false);
  });
});
