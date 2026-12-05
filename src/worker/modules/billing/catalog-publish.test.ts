import { beforeAll, describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/index.ts';
import type { CatalogPublishStatus } from '../../../shared/contracts/catalog-publish.ts';
import { createApp } from '../../app.ts';
import { all, first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { startDueHolds } from './catalog-hold-due.ts';
import { handleCatalogPublishMove } from './jobs-catalog-publish.ts';
import { projectOrg } from './projection.ts';

const fake = fakeAuth();
const DAY = 86_400_000;
const BASE = '/api/v1/platform/catalog/versions';
let rk: RetentionKit;
let app: ReturnType<typeof createApp>;
let root: Record<string, string>;
let rootStale: Record<string, string>;

beforeAll(async () => {
  rk = await retentionKit();
  // The effective-values view reads the database clock, so a notice's expiry must sit in real time.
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

/** Opens a draft that sets the starter preset's template limit. */
async function draft(templates: number, plan = 'starter') {
  const made = await call('POST', BASE, root);
  expect(made.status).toBe(201);
  const { version, etag } = (await made.json()) as { version: number; etag: string };
  const patched = await call(
    'PATCH',
    `${BASE}/${version}`,
    { ...root, 'if-match': etag },
    { planValues: { [plan]: { templates } } },
  );
  expect(patched.status).toBe(200);
  return version;
}

const statusOf = async (version: number) =>
  (await (
    await call('GET', `${BASE}/${version}/publish-status`, root)
  ).json()) as CatalogPublishStatus;

/** A publish that raises a gate is held 24 h: bring its due time to now and let the cron start it. */
async function publish(version: number, noticeDays = 0) {
  const res = await call('POST', `${BASE}/${version}/publish`, root, {
    movePrices: 'none',
    noticeDays,
  });
  const body = (await res.clone().json()) as { held?: boolean; holdId?: string };
  if (!body.held) return res;
  await run(rk.kit.env.DB, 'UPDATE catalog_publish_holds SET scheduled_for = ? WHERE id = ?', [
    rk.kit.clock.now(),
    body.holdId,
  ]);
  await startDueHolds(jobCtxOf(rk.kit));
  return new Response(JSON.stringify(await statusOf(version)), { status: 202 });
}

/** Runs the queued job until the run leaves `running`, as the queue consumer would. */
async function drain(runId: string) {
  const ctx = jobCtxOf(rk.kit);
  for (let i = 0; i < 40; i++) {
    const row = await first<{ status: string }>(
      rk.kit.env.DB,
      'SELECT status FROM catalog_publish_runs WHERE id = ?',
      [runId],
    );
    if (row?.status !== 'running') return row?.status;
    await handleCatalogPublishMove({ kind: 'catalog.publish_move', runId }, ctx);
  }
  throw new Error('run did not finish');
}

let seq = 0;
async function starterOrg(interval: 'month' | 'year' = 'month', termEndsAt: number | null = null) {
  const { orgId } = await rk.org(['org_admin']);
  const db = rk.kit.env.DB;
  const now = rk.kit.clock.now();
  await run(
    db,
    `UPDATE org_entitlements SET preset = 'starter', updated_at = ?,
       preset_revision = (SELECT revision FROM entitlement_preset_meta WHERE preset = 'starter') WHERE org_id = ?`,
    [now, orgId],
  );
  await run(db, 'DELETE FROM billing_subscriptions WHERE org_id = ?', [orgId]);
  await run(
    db,
    `INSERT INTO billing_subscriptions (id, org_id, catalog_version, plan_id, interval, status, starts_at, term_ends_at, change_kind)
     VALUES (?, ?, 1, 'starter', ?, 'active', ?, ?, 'admin')`,
    [`pub-sub-${++seq}`, orgId, interval, now - 100 * DAY, termEndsAt],
  );
  return orgId;
}

const templates = async (orgId: string) => {
  const row = await first<{ value: string }>(
    rk.kit.env.DB,
    "SELECT value FROM org_entitlement_values WHERE org_id = ? AND key = 'templates'",
    [orgId],
  );
  return row ? JSON.parse(row.value) : undefined;
};
const notice = (orgId: string) =>
  first<{ value: string; expires_at: number; source_id: string }>(
    rk.kit.env.DB,
    "SELECT value, expires_at, source_id FROM org_entitlement_grants WHERE org_id = ? AND source = 'catalog_notice' AND key = 'templates'",
    [orgId],
  );

describe('publishing a catalog version', () => {
  it('moves all 9 presets and applies a raise now', async () => {
    const orgId = await starterOrg();
    const version = await draft(8);
    const res = await publish(version);
    expect(res.status).toBe(202);
    const started = (await res.json()) as CatalogPublishStatus;
    expect(started).toMatchObject({ status: 'running', presetsTotal: 9, presetsDone: 0 });
    expect(await drain(started.runId)).toBe('done');
    expect(await statusOf(version)).toMatchObject({
      status: 'done',
      presetsDone: 9,
      presetsTotal: 9,
      current: null,
    });
    expect(await templates(orgId)).toBe(8);
    const audit = await first<{ n: number }>(
      rk.kit.env.DB,
      "SELECT count(*) AS n FROM audit_log WHERE action = 'platform.catalog.publish'",
    );
    expect(audit?.n).toBe(1);
  });

  it('holds a reduction until the next period after the notice', async () => {
    const orgId = await starterOrg();
    const version = await draft(4);
    const started = (await (await publish(version, 10)).json()) as CatalogPublishStatus;
    expect(await drain(started.runId)).toBe('done');
    const held = await notice(orgId);
    expect(held).toMatchObject({ value: '8', source_id: `v${version}` });
    const now = rk.kit.clock.now();
    expect(held?.expires_at).toBeGreaterThanOrEqual(now + 10 * DAY);
    expect(held?.expires_at).toBeLessThan(now + 10 * DAY + 32 * DAY);
    expect(await templates(orgId)).toBe(8);
    expect((await statusOf(version)).notices).toBeGreaterThan(0);

    rk.kit.clock.advance((held?.expires_at ?? 0) - now + 1);
    await projectOrg(jobCtxOf(rk.kit), orgId);
    expect(await notice(orgId)).toBeNull();
    rk.kit.clock.set(now);
  });

  it('keeps an annual org to its term end', async () => {
    const termEnd = rk.kit.clock.now() + 200 * DAY;
    const orgId = await starterOrg('year', termEnd);
    const version = await draft(2);
    const started = (await (await publish(version, 10)).json()) as CatalogPublishStatus;
    expect(await drain(started.runId)).toBe('done');
    const held = await notice(orgId);
    expect(held).not.toBeNull();
    expect(Math.abs((held?.expires_at ?? 0) - termEnd)).toBeLessThan(2 * DAY);
  });

  it('resumes a failed run where it stopped', async () => {
    const version = await draft(3);
    const started = (await (await publish(version)).json()) as CatalogPublishStatus;
    rk.kit.queue.fail = true;
    expect(await drain(started.runId)).toBe('failed');
    rk.kit.queue.fail = false;
    const failed = await statusOf(version);
    expect(failed.status).toBe('failed');
    expect(failed.errorCode).toBeTruthy();
    expect(failed.presetsDone).toBeLessThan(9);

    const again = await publish(version);
    expect(again.status).toBe(202);
    expect(((await again.json()) as CatalogPublishStatus).runId).toBe(started.runId);
    expect(await drain(started.runId)).toBe('done');
    expect(await statusOf(version)).toMatchObject({ status: 'done', presetsDone: 9 });
  });

  /** A personal org (migration 0216) sits on `legacy` at preset revision 0 while the preset has no recorded edit. */
  async function behindLegacyOrg() {
    const { orgId } = await rk.org(['org_admin']);
    const db = rk.kit.env.DB;
    await run(
      db,
      "UPDATE entitlement_preset_meta SET previous_values = NULL WHERE preset = 'legacy'",
    );
    await run(
      db,
      "UPDATE org_entitlements SET preset = 'legacy', preset_revision = 0 WHERE org_id = ?",
      [orgId],
    );
    return orgId;
  }
  const caughtUp = async (orgId: string) =>
    (
      await first<{ ok: number }>(
        rk.kit.env.DB,
        `SELECT e.preset_revision = m.revision AS ok FROM org_entitlements e
         JOIN entitlement_preset_meta m ON m.preset = e.preset WHERE e.org_id = ?`,
        [orgId],
      )
    )?.ok;

  it('moves legacy orgs that wait for an unrecorded edit, then applies the edit', async () => {
    const orgId = await behindLegacyOrg();
    const version = await draft(500, 'legacy');
    const started = (await (await publish(version)).json()) as CatalogPublishStatus;
    expect(await drain(started.runId)).toBe('done');
    expect(await caughtUp(orgId)).toBe(1);
    expect(await templates(orgId)).toBe(500);
  });

  it('moves legacy orgs that wait when the version leaves legacy as it is', async () => {
    const orgId = await behindLegacyOrg();
    const version = await draft(9);
    const started = (await (await publish(version)).json()) as CatalogPublishStatus;
    expect(await drain(started.runId)).toBe('done');
    expect(await caughtUp(orgId)).toBe(1);
  });

  it('fails on a recorded edit that orgs still wait for, and a failed legacy run resumes with its id', async () => {
    const orgId = await behindLegacyOrg();
    await run(
      rk.kit.env.DB,
      "UPDATE entitlement_preset_meta SET previous_values = '{}' WHERE preset = 'legacy'",
    );
    const version = await draft(501, 'legacy');
    const started = (await (await publish(version)).json()) as CatalogPublishStatus;
    expect(await drain(started.runId)).toBe('failed');
    expect(await statusOf(version)).toMatchObject({
      status: 'failed',
      errorCode: 'PRESET_MOVING',
      current: 'legacy',
      presetsDone: 6,
    });
    expect(await caughtUp(orgId)).toBe(0);

    await run(
      rk.kit.env.DB,
      "UPDATE entitlement_preset_meta SET previous_values = NULL WHERE preset = 'legacy'",
    );
    const again = (await (await publish(version)).json()) as CatalogPublishStatus;
    expect(again.runId).toBe(started.runId);
    expect(await drain(started.runId)).toBe('done');
    expect(await caughtUp(orgId)).toBe(1);
    expect(await templates(orgId)).toBe(501);
  });

  it('keeps a standing override when it moves a legacy org that waits for an unrecorded edit', async () => {
    const orgId = await behindLegacyOrg();
    await run(
      rk.kit.env.DB,
      `INSERT INTO org_entitlement_overrides (org_id, key, value, note, expires_at, updated_at)
       VALUES (?, 'templates', '7', 'test', NULL, ?)`,
      [orgId, rk.kit.clock.now()],
    );
    const version = await draft(502, 'legacy');
    const started = (await (await publish(version)).json()) as CatalogPublishStatus;
    expect(await drain(started.runId)).toBe('done');
    expect(await caughtUp(orgId)).toBe(1);
    expect(await templates(orgId)).toBe(7);
    const kept = await first<{ value: string }>(
      rk.kit.env.DB,
      "SELECT value FROM org_entitlement_overrides WHERE org_id = ? AND key = 'templates'",
      [orgId],
    );
    expect(kept?.value).toBe('7');
  });

  it('allows one run at a time and refuses a stale session', async () => {
    const first = await draft(4);
    const running = (await (await publish(first)).json()) as CatalogPublishStatus;
    const second = await draft(5);
    const refused = await publish(second);
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { code: string }).code).toBe('CATALOG_PUBLISH_RUNNING');
    const stale = await call('POST', `${BASE}/${second}/publish`, rootStale, {
      movePrices: 'none',
      noticeDays: 0,
    });
    expect(stale.status).toBe(403);
    expect(((await stale.json()) as { code: string }).code).toBe('STEP_UP_REQUIRED');
    expect(await drain(running.runId)).toBe('done');
  });

  it('retires an older version and refuses the newest', async () => {
    const rows = await all<{ version: number }>(
      rk.kit.env.DB,
      "SELECT version FROM catalog_versions WHERE status = 'published' ORDER BY version",
    );
    const newest = rows[rows.length - 1]?.version ?? 0;
    const current = await call('POST', `${BASE}/${newest}/retire`, root);
    expect(current.status).toBe(409);
    expect(((await current.json()) as { code: string }).code).toBe('CATALOG_CURRENT');
    const res = await call('POST', `${BASE}/1/retire`, root);
    expect(res.status).toBe(202);
    const retiring = (await res.json()) as CatalogPublishStatus;
    expect(retiring.kind).toBe('retire');
    expect(await drain(retiring.runId)).toBe('done');
    const again = await call('POST', `${BASE}/1/retire`, root);
    expect(again.status).toBe(409);
  });
});
