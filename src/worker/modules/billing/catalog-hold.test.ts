import { beforeAll, describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/index.ts';
import type {
  CatalogImpact,
  CatalogPublishHold,
} from '../../../shared/contracts/catalog-publish.ts';
import { createApp } from '../../app.ts';
import { all, first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { startDueHolds } from './catalog-hold-due.ts';

const fake = fakeAuth();
const HOUR = 3_600_000;
const BASE = '/api/v1/platform/catalog/versions';
let rk: RetentionKit;
let app: ReturnType<typeof createApp>;
let root: Record<string, string>;
let rootStale: Record<string, string>;
let key: Record<string, string>;

beforeAll(async () => {
  rk = await retentionKit();
  rk.kit.clock.set(Date.now());
  fake.bindSessions(rk.kit.env.DB, rk.kit.clock);
  fake.bindApiKeys(rk.kit.env, rk.kit.clock);
  app = createApp({ stores: fake.stores, clock: rk.kit.clock });
  const user = await rk.platform();
  const now = rk.kit.clock.now();
  root = fake.session({ userId: user.userId, roles: ['admin', 'user'], authTime: now });
  rootStale = fake.session({
    userId: user.userId,
    roles: ['admin', 'user'],
    authTime: now - 60 * 60_000,
  });
  key = fake.platformKey({ scopes: ['platform:catalog', 'platform:billing.money'] });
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

/** One draft for the whole file: a held draft stays a draft, and only one draft exists at a time. */
async function draft(templates: number) {
  const made = await call('POST', BASE, root);
  const { version, etag } = (await made.json()) as { version: number; etag: string };
  const patched = await call(
    'PATCH',
    `${BASE}/${version}`,
    { ...root, 'if-match': etag },
    { planValues: { starter: { templates } } },
  );
  expect(patched.status).toBe(200);
  return version;
}

const publish = (version: number, headers = root) =>
  call('POST', `${BASE}/${version}/publish`, headers, { movePrices: 'none', noticeDays: 0 });
const cancel = (version: number, headers = root) =>
  call('POST', `${BASE}/${version}/publish/cancel`, headers);
const runs = async (version: number) =>
  (
    await all<{ id: string }>(
      rk.kit.env.DB,
      "SELECT id FROM catalog_publish_runs WHERE version = ? AND kind = 'publish'",
      [version],
    )
  ).length;

let version = 0;

describe('catalog publish hold', () => {
  beforeAll(async () => {
    version = await draft(8);
  });

  it('reports the impact per plan and gate', async () => {
    const res = await call('GET', `${BASE}/${version}/impact`, root);
    const impact = (await res.json()) as CatalogImpact;
    expect(impact.holdHours).toBe(24);
    expect(impact.changes).toContainEqual(
      expect.objectContaining({ key: 'templates', preset: 'starter', kind: 'up' }),
    );
    expect(impact.raises).toBeGreaterThan(0);
  });

  it('is session only: a money key gets 403, a stale session needs step-up', async () => {
    expect((await publish(version, key)).status).toBe(403);
    const stale = await publish(version, rootStale);
    expect(stale.status).toBe(403);
    expect(((await stale.json()) as { code: string }).code).toBe('STEP_UP_REQUIRED');
    expect((await cancel(version, key)).status).toBe(403);
    expect((await cancel(version, rootStale)).status).toBe(403);
  });

  it('holds a raise, starts no run and mails every platform admin', async () => {
    const sent = rk.mail.length;
    const res = await publish(version);
    expect(res.status).toBe(202);
    const hold = (await res.json()) as CatalogPublishHold;
    expect(hold).toMatchObject({
      held: true,
      version,
      raises: expect.arrayContaining(['templates']),
    });
    expect(hold.scheduledFor).toBe(rk.kit.clock.now() + 24 * HOUR);
    expect(await runs(version)).toBe(0);
    expect(rk.mail.length).toBeGreaterThan(sent);
    expect(rk.mail.at(-1)?.subject).toBe(`Catalog v${version} is held`);
    const audit = await first<{ n: number }>(
      rk.kit.env.DB,
      "SELECT count(*) AS n FROM audit_log WHERE action = 'platform.catalog.publish_held' AND target_id = ?",
      [String(version)],
    );
    expect(audit?.n).toBe(1);
  });

  it('refuses a save and a second publish while the hold is open', async () => {
    const again = await publish(version);
    expect(again.status).toBe(409);
    expect(((await again.json()) as { code: string }).code).toBe('CATALOG_PUBLISH_HELD');
    const read = await call('GET', `${BASE}/${version}`, root);
    const patched = await call(
      'PATCH',
      `${BASE}/${version}`,
      { ...root, 'if-match': read.headers.get('etag') ?? '' },
      { planValues: { starter: { templates: 9 } } },
    );
    expect(patched.status).toBe(409);
    expect(((await patched.json()) as { code: string }).code).toBe('CATALOG_PUBLISH_HELD');
  });

  it('does nothing before the hold is due', async () => {
    await startDueHolds(jobCtxOf(rk.kit));
    expect(await runs(version)).toBe(0);
  });

  it('never starts a cancelled hold', async () => {
    const res = await cancel(version);
    expect(res.status).toBe(200);
    expect(((await res.json()) as CatalogPublishHold).cancelledAt).not.toBeNull();
    await run(rk.kit.env.DB, 'UPDATE catalog_publish_holds SET scheduled_for = ?', [
      rk.kit.clock.now(),
    ]);
    await startDueHolds(jobCtxOf(rk.kit));
    expect(await runs(version)).toBe(0);
    expect((await cancel(version)).status).toBe(404);
  });

  it('starts exactly one run when a new hold is due, and again does nothing', async () => {
    expect((await publish(version)).status).toBe(202);
    await run(
      rk.kit.env.DB,
      'UPDATE catalog_publish_holds SET scheduled_for = ? WHERE cancelled_at IS NULL',
      [rk.kit.clock.now()],
    );
    await startDueHolds(jobCtxOf(rk.kit));
    await startDueHolds(jobCtxOf(rk.kit));
    expect(await runs(version)).toBe(1);
    const status = await call('GET', `${BASE}/${version}/publish-status`, root);
    expect(((await status.json()) as { status: string }).status).toBe('running');
  });
});
