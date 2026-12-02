// Default enrolment (WP2): the minute sweep creates org rows on the platform's checked credential, Test On at once,
// Live On only after that org's own Test save, and never touches a row anyone else wrote.
import { env } from 'cloudflare:workers';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { makeOrg } from '../../../../test/helpers/index.ts';
import { ManualClock, systemClock } from '../../platform/clock.ts';
import { all, first, run, type SqlValue } from '../../platform/db.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { ensureCredentialRefKeyset } from '../passes/credential-keyset.ts';
import { savePlatformCredential } from './credential-service.ts';
import {
  DEFAULT_ENROLMENT_COMMIT_LIMIT,
  DEFAULT_ENROLMENT_READ_LIMIT,
  sweepDefaultEnrolments,
} from './enrolment-default.ts';
import { holdEnrolment } from './enrolment-hold.ts';
import { disableEnrolment, enableEnrolment, setEnrolmentSource } from './enrolment-service.ts';
import { legacyOn, seedLegacyAccount } from './legacy-on-test-fixtures.ts';
import { setWalletReleaseForTest } from './provider-policy.ts';
import { addCheck } from './repo-wallet-credentials-test-fixtures.ts';
import { receiptSeeder } from './repo-wallet-enrolments-test-fixtures.ts';
import { type Kit, kit, type Mode } from './wallet-wa1b-test-fixtures.ts';

let k: Kit;
let restore: (() => void)[] = [];
const creds = {} as Record<Mode, { id: string; versionId: string }>;
beforeAll(async () => {
  k = await kit();
  await ensureCredentialRefKeyset(env.DB, k.env);
  const admin = await k.admin('test');
  for (const mode of ['test', 'live'] as const) {
    const saved = await savePlatformCredential(k.ctx, admin.auth, {
      mode,
      provider: 'google',
      expectedRevision: 0,
      credentials: k.google(mode === 'test' ? '777000111' : '777000222'),
    });
    const v = await first<{ v: string }>(
      env.DB,
      'SELECT current_version_id AS v FROM wallet_credentials WHERE id = ?',
      [saved.id],
    );
    creds[mode] = { id: saved.id, versionId: v?.v ?? '' };
    await addCheck(saved.id, creds[mode].versionId);
  }
}, 30_000);
afterEach(() => {
  for (const undo of restore) undo();
  restore = [];
});
afterAll(() => undefined);

/** Google released in Test and Live (Samsung stays dark). */
const releaseGoogle = () =>
  restore.push(setWalletReleaseForTest('released', { provider: 'google' }));

const job = (clock = systemClock) => createJobContext(env as typeof k.env, 'test', { clock });
const sweep = () => sweepDefaultEnrolments(job());
const one = async <T>(q: string, args: SqlValue[]) => (await first<T>(env.DB, q, args)) as T;
const rowOf = (orgId: string, mode: Mode) =>
  first<{
    id: string;
    enabled_at: number | null;
    credential_source_id: string | null;
    enrolment_revision: number;
    has_hmac: number;
  }>(
    env.DB,
    `SELECT id, enabled_at, credential_source_id, enrolment_revision, hmac_ciphertext IS NOT NULL AS has_hmac
     FROM wallet_provider_accounts WHERE org_id = ? AND mode = ? AND provider = 'google' AND brand_id IS NULL`,
    [orgId, mode],
  );
const eventCount = async () =>
  (await one<{ n: number }>('SELECT COUNT(*) AS n FROM wallet_enrolment_events', [])).n;
const rowCount = async () =>
  (await one<{ n: number }>('SELECT COUNT(*) AS n FROM wallet_provider_accounts', [])).n;
const counts = async (orgId: string) =>
  (await rowOf(orgId, 'test')) === null && (await rowOf(orgId, 'live')) === null;

describe('the default enrolment sweep', () => {
  it('enrols an eligible org: Test On with its own key, Live Off until its Test save', async () => {
    releaseGoogle();
    const org = await k.org();
    await sweep();
    const test = await rowOf(org.id, 'test');
    expect(test).toMatchObject({
      credential_source_id: creds.test.id,
      has_hmac: 1,
      enrolment_revision: 2,
    });
    expect(test?.enabled_at).not.toBeNull();
    const live = await rowOf(org.id, 'live');
    expect(live).toMatchObject({ credential_source_id: creds.live.id, has_hmac: 1 });
    expect(live?.enabled_at).toBeNull();
    const source = await one<{ reason: string; actor_type: string }>(
      "SELECT reason, actor_type FROM wallet_enrolment_events WHERE account_id = ? AND kind = 'source'",
      [test?.id],
    );
    expect(source).toEqual({ reason: 'default', actor_type: 'system' });

    // A Test save for this org's own account turns Live On on the next tick.
    await sweep();
    expect((await rowOf(org.id, 'live'))?.enabled_at).toBeNull();
    await receiptSeeder(k.f, org.id).google(
      { id: test?.id ?? '', orgId: org.id, mode: 'test', provider: 'google' },
      Date.now() + 1000,
    );
    await addCheck(creds.live.id, creds.live.versionId);
    await sweep();
    expect((await rowOf(org.id, 'live'))?.enabled_at).not.toBeNull();
  });

  it("does not turn Live On on another org's Test save", async () => {
    releaseGoogle();
    const a = await k.org();
    const b = await k.org();
    await sweep();
    const aTest = await rowOf(a.id, 'test');
    await receiptSeeder(k.f, a.id).google(
      { id: aTest?.id ?? '', orgId: a.id, mode: 'test', provider: 'google' },
      Date.now() + 1000,
    );
    await sweep();
    expect((await rowOf(a.id, 'live'))?.enabled_at).not.toBeNull();
    expect((await rowOf(b.id, 'live'))?.enabled_at).toBeNull();
  });

  it('writes nothing on a second sweep', async () => {
    releaseGoogle();
    await k.org();
    await sweep();
    const [events, rows] = [await eventCount(), await rowCount()];
    await sweep();
    expect([await eventCount(), await rowCount()]).toEqual([events, rows]);
  });

  it('enrols a personal org', async () => {
    releaseGoogle();
    const user = await k.admin('test');
    const org = await makeOrg(k.f, { personalUserId: user.user.id });
    await sweep();
    expect((await rowOf(org.id, 'test'))?.enabled_at).not.toBeNull();
  });

  it('skips orgs that are suspended, deleted, developer, off the plan or channel-blocked', async () => {
    releaseGoogle();
    const suspended = await k.org();
    await run(env.DB, "UPDATE orgs SET status = 'suspended' WHERE id = ?", [suspended.id]);
    const deleted = await k.org();
    await run(env.DB, "UPDATE orgs SET status = 'deleted' WHERE id = ?", [deleted.id]);
    const developer = await makeOrg(k.f, { kind: 'developer' });
    const noPlan = await k.org();
    await run(
      env.DB,
      "INSERT INTO org_entitlement_overrides (org_id, key, value, updated_at) VALUES (?, 'wallet.google', '0', 1)",
      [noPlan.id],
    );
    const blocked = await k.org();
    await run(
      env.DB,
      "INSERT INTO settings (scope, key, value, updated_at) VALUES (?, 'channels.blocked', '[\"google\"]', 1)",
      [`org:${blocked.id}`],
    );
    await sweep();
    for (const o of [suspended, deleted, developer, noPlan, blocked])
      expect(await counts(o.id)).toBe(true);
  });

  it('skips a dark or draining provider, a missing platform credential and a stale check', async () => {
    const org = await k.org();
    restore.push(setWalletReleaseForTest('dark', { provider: 'google' }));
    await sweep();
    expect(await counts(org.id)).toBe(true);
    restore.push(setWalletReleaseForTest('draining', { provider: 'google' }));
    await sweep();
    expect(await counts(org.id)).toBe(true);
    // Samsung is released but has no platform credential.
    restore.push(setWalletReleaseForTest('released', { provider: 'samsung' }));
    await sweep();
    expect(
      await first(
        env.DB,
        "SELECT 1 FROM wallet_provider_accounts WHERE org_id = ? AND provider = 'samsung'",
        [org.id],
      ),
    ).toBeNull();
    // Two days on, the last check is stale.
    releaseGoogle();
    const later = new ManualClock();
    later.set(Date.now() + 2 * 86_400_000);
    await sweepDefaultEnrolments(job(later));
    expect(await counts(org.id)).toBe(true);
  });

  it('leaves every row someone else wrote alone', async () => {
    releaseGoogle();
    // A row a user sourced and never turned On.
    const picked = await k.org();
    const pm = await k.member(picked.id, 'test');
    await setEnrolmentSource(k.ctx, pm.auth, picked.id, 'google', {
      source: 'platform',
      expectedRevision: 0,
    });
    // A row the org switched Off after it was On.
    const off = await k.org();
    const om = await k.member(off.id, 'test');
    await setEnrolmentSource(k.ctx, om.auth, off.id, 'google', {
      source: 'platform',
      expectedRevision: 0,
    });
    await addCheck(creds.test.id, creds.test.versionId);
    await enableEnrolment(k.ctx, om.auth, off.id, 'google', { expectedRevision: 1 });
    await disableEnrolment(k.ctx, om.auth, off.id, 'google', { expectedRevision: 2 });
    // A legacy envelope row.
    const legacy = await k.org();
    const lm = await k.member(legacy.id, 'test');
    const configured = await seedLegacyAccount(k.ctx, lm.auth, {
      orgId: legacy.id,
      mode: 'test',
      provider: 'google',
      expectedRevision: 0,
      credentials: k.google('777000333'),
    });
    await legacyOn(env.DB, configured.accountId);
    const before = {
      picked: await rowOf(picked.id, 'test'),
      off: await rowOf(off.id, 'test'),
      legacy: await rowOf(legacy.id, 'test'),
    };
    await sweep();
    expect(await rowOf(picked.id, 'test')).toEqual(before.picked);
    expect(await rowOf(off.id, 'test')).toEqual(before.off);
    expect(await rowOf(legacy.id, 'test')).toEqual(before.legacy);
    expect((await rowOf(off.id, 'test'))?.enabled_at).toBeNull();
  });

  it('leaves a held default row Off', async () => {
    releaseGoogle();
    const org = await k.org();
    await sweep();
    const live = await rowOf(org.id, 'live');
    const admin = await k.admin('live');
    await holdEnrolment(
      k.ctx,
      admin.auth,
      { orgId: org.id, mode: 'live', provider: 'google' },
      'abuse',
    );
    const test = await rowOf(org.id, 'test');
    await receiptSeeder(k.f, org.id).google(
      { id: test?.id ?? '', orgId: org.id, mode: 'test', provider: 'google' },
      Date.now() + 1000,
    );
    await addCheck(creds.live.id, creds.live.versionId);
    await sweep();
    expect((await rowOf(org.id, 'live'))?.enabled_at).toBeNull();
    expect((await rowOf(org.id, 'live'))?.id).toBe(live?.id);
  });

  it('survives a race with the org picking its own source', async () => {
    releaseGoogle();
    const org = await k.org();
    const m = await k.member(org.id, 'test');
    const picked = setEnrolmentSource(k.ctx, m.auth, org.id, 'google', {
      source: 'platform',
      expectedRevision: 0,
    }).catch(() => null);
    await Promise.all([sweep(), picked]);
    const rows = await all(
      env.DB,
      "SELECT id FROM wallet_provider_accounts WHERE org_id = ? AND mode = 'test' AND provider = 'google'",
      [org.id],
    );
    expect(rows).toHaveLength(1);
  });

  it('commits at most the per-tick cap per provider and mode', async () => {
    releaseGoogle();
    await sweep();
    for (let i = 0; i < DEFAULT_ENROLMENT_COMMIT_LIMIT + 3; i++) await k.org();
    const before = await rowCount();
    await sweep();
    // Test and Live each commit up to the cap.
    expect((await rowCount()) - before).toBe(DEFAULT_ENROLMENT_COMMIT_LIMIT * 2);
  });

  it('counts a failed attempt toward the cap and rotates, so failing orgs cannot starve a healthy one', async () => {
    releaseGoogle();
    await sweep();
    const failing: string[] = [];
    for (let i = 0; i < DEFAULT_ENROLMENT_READ_LIMIT + 5; i++) failing.push((await k.org()).id);
    const healthy = await k.org();
    const quoted = failing.map((id) => `'${id}'`).join(',');
    await run(
      env.DB,
      `CREATE TRIGGER wallet_default_test_fail BEFORE INSERT ON wallet_provider_accounts
       WHEN NEW.org_id IN (${quoted}) BEGIN SELECT RAISE(ABORT, 'test failure'); END`,
    );
    try {
      for (let tick = 0; tick < 100 && !(await rowOf(healthy.id, 'test'))?.enabled_at; tick++)
        await sweep();
      expect((await rowOf(healthy.id, 'test'))?.enabled_at).not.toBeNull();
    } finally {
      await run(env.DB, 'DROP TRIGGER wallet_default_test_fail');
      for (const id of failing)
        await run(env.DB, "UPDATE orgs SET status = 'suspended' WHERE id = ?", [id]);
    }
  });

  it('counts a create whose enable then fails, and logs the enable failure by its own code', async () => {
    releaseGoogle();
    await sweep();
    const org = await k.org();
    await run(
      env.DB,
      `CREATE TRIGGER wallet_default_test_enable_fail BEFORE INSERT ON wallet_enrolment_events
       WHEN NEW.kind = 'enable' AND NEW.org_id = '${org.id}' BEGIN SELECT RAISE(ABORT, 'test failure'); END`,
    );
    const logged: { event: string; data?: Record<string, unknown> }[] = [];
    const base = job().log;
    const log = {
      ...base,
      error: (event: string, data?: Record<string, unknown>) => logged.push({ event, data }),
      child: () => log,
    };
    try {
      await sweepDefaultEnrolments(
        createJobContext(env as typeof k.env, 'test', { clock: systemClock, log }),
      );
    } finally {
      await run(env.DB, 'DROP TRIGGER wallet_default_test_enable_fail');
    }
    expect((await rowOf(org.id, 'test'))?.enabled_at).toBeNull();
    expect(await rowOf(org.id, 'test')).not.toBeNull();
    const mine = logged.filter((l) => l.data?.orgId === org.id);
    expect(mine.map((l) => l.event)[0]).toBe('wallet.enrolment_default_enable_failed');
    expect(mine[0]?.data?.code).toEqual(expect.any(String));
  });
});
