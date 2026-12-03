// The candidate reads of the default enrolment job, row by row.
import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { makeOrg } from '../../../../test/helpers/index.ts';
import { systemClock } from '../../platform/clock.ts';
import { first, run } from '../../platform/db.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { savePlatformCredential } from './credential-service.ts';
import { enrolOn } from './enrolled-test-fixtures.ts';
import { sweepDefaultEnrolments } from './enrolment-default.ts';
import { holdEnrolment } from './enrolment-hold.ts';
import { disableEnrolment, revokeEnrolment, setEnrolmentSource } from './enrolment-service.ts';
import { setWalletReleaseForTest } from './provider-policy.ts';
import { defaultCreateCandidates, defaultEnableCandidates } from './repo-enrolment-default.ts';
import { addCheck } from './repo-wallet-credentials-test-fixtures.ts';
import { receiptSeeder } from './repo-wallet-enrolments-test-fixtures.ts';
import { type Kit, kit, type Mode } from './wallet-wa1b-test-fixtures.ts';

let k: Kit;
const creds = {} as Record<Mode, { id: string; versionId: string }>;
beforeAll(async () => {
  k = await kit();
  const admin = await k.admin('test');
  for (const mode of ['test', 'live'] as const) {
    const saved = await savePlatformCredential(k.ctx, admin.auth, {
      mode,
      provider: 'google',
      expectedRevision: 0,
      credentials: k.google(mode === 'test' ? '777000666' : '777000777'),
    });
    const v = await first<{ v: string }>(
      env.DB,
      'SELECT current_version_id AS v FROM wallet_credentials WHERE id = ?',
      [saved.id],
    );
    creds[mode] = { id: saved.id, versionId: v?.v ?? '' };
  }
}, 30_000);

const ids = async (q: Promise<{ org_id: string }[]>) => (await q).map((r) => r.org_id);
const create = (mode: Mode = 'test') => defaultCreateCandidates(env.DB, 'google', mode, 1000, '');
const enable = (mode: Mode = 'test', since = Date.now() - 86_400_000) =>
  defaultEnableCandidates(env.DB, 'google', mode, creds[mode].id, since, 1000, '');

describe('defaultCreateCandidates', () => {
  it('lists an org with no org row and none of the excluded states', async () => {
    const ok = await k.org();
    const suspended = await k.org();
    await run(env.DB, "UPDATE orgs SET status = 'suspended' WHERE id = ?", [suspended.id]);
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
    const hasRow = await k.org();
    const m = await k.member(hasRow.id, 'test');
    await setEnrolmentSource(k.ctx, m.auth, hasRow.id, 'google', {
      source: 'platform',
      expectedRevision: 0,
    });
    const listed = await ids(create());
    expect(listed).toContain(ok.id);
    for (const o of [suspended, developer, noPlan, blocked, hasRow])
      expect(listed).not.toContain(o.id);
    // The row is per mode: Live still lists the org whose Test row exists.
    expect(await ids(create('live'))).toContain(hasRow.id);
  });

  it('is ordered by org id and bounded', async () => {
    for (let i = 0; i < 3; i++) await k.org();
    const rows = await defaultCreateCandidates(env.DB, 'google', 'test', 2, '');
    expect(rows).toHaveLength(2);
    const all = await ids(create());
    expect(rows.map((r) => r.org_id)).toEqual(all.slice(0, 2));
    // Ordered by the id tail; a pivot starts after it and wraps.
    const tail = (id: string) => id.slice(-12);
    expect(all.map(tail)).toEqual(all.map(tail).sort());
    const pivot = tail(all[1] ?? '');
    const rotated = await ids(defaultCreateCandidates(env.DB, 'google', 'test', 1000, pivot));
    expect(rotated.map(tail).slice(0, 2)).toEqual(
      all
        .map(tail)
        .filter((t) => t > pivot)
        .slice(0, 2),
    );
    expect([...rotated].sort()).toEqual([...all].sort());
  });
});

describe('defaultEnableCandidates', () => {
  async function waiting() {
    const restore = setWalletReleaseForTest('released', { provider: 'google' });
    await addCheck(creds.test.id, creds.test.versionId);
    // A Test row is created and turned On by the sweep; sourcing Live only (checks are stale for it) leaves it Off.
    await sweepDefaultEnrolments(
      createJobContext(env as typeof k.env, 'test', { clock: systemClock }),
    );
    restore();
  }

  it('lists a Live row Off only after the org own Test save, and never a user-sourced row', async () => {
    const org = await k.org();
    const picked = await k.org();
    const pm = await k.member(picked.id, 'test');
    await addCheck(creds.live.id, creds.live.versionId);
    await setEnrolmentSource(k.ctx, pm.auth, picked.id, 'google', {
      source: 'platform',
      expectedRevision: 0,
    });
    await waiting();
    expect(await ids(enable('live'))).not.toContain(org.id);
    const test = await first<{ id: string }>(
      env.DB,
      "SELECT id FROM wallet_provider_accounts WHERE org_id = ? AND mode = 'test' AND brand_id IS NULL",
      [org.id],
    );
    await receiptSeeder(k.f, org.id).google(
      { id: test?.id ?? '', orgId: org.id, mode: 'test', provider: 'google' },
      Date.now() + 1000,
    );
    const live = await enable('live');
    expect(live.map((r) => r.org_id)).toContain(org.id);
    expect(live.map((r) => r.org_id)).not.toContain(picked.id);
    // A check older than the window drops it.
    expect(await ids(enable('live', Date.now() + 86_400_000))).not.toContain(org.id);
  });
  const withTestReceipt = async (
    spoil: (testRowId: string, orgId: string) => Promise<void>,
    before?: (orgId: string) => Promise<void>,
  ) => {
    const org = await k.org();
    await before?.(org.id);
    await waiting();
    const test = await first<{ id: string }>(
      env.DB,
      "SELECT id FROM wallet_provider_accounts WHERE org_id = ? AND mode = 'test' AND brand_id IS NULL",
      [org.id],
    );
    await spoil(test?.id ?? '', org.id);
    await receiptSeeder(k.f, org.id).google(
      { id: test?.id ?? '', orgId: org.id, mode: 'test', provider: 'google' },
      Date.now() + 1000,
    );
    return org.id;
  };
  const orgOff = async (orgId: string) =>
    disableEnrolment(k.ctx, (await k.member(orgId, 'test')).auth, orgId, 'google', {
      expectedRevision: 2,
    });

  it('needs the Test row On, not held or revoked, and on a platform source', async () => {
    const off = await withTestReceipt((_, orgId) => orgOff(orgId).then(() => undefined));
    const held = await withTestReceipt(async (_, orgId) => {
      const admin = await k.admin('test');
      await holdEnrolment(k.ctx, admin.auth, { orgId, mode: 'test', provider: 'google' }, 'abuse');
    });
    const revoked = await withTestReceipt(async (_, orgId) => {
      await orgOff(orgId);
      await revokeEnrolment(k.ctx, (await k.member(orgId, 'test')).auth, orgId, 'google', {
        expectedRevision: 3,
      });
    });
    // The org's Test row is On on its own verified credential; only the Live row comes from the job.
    const own = await withTestReceipt(
      async () => undefined,
      async (orgId) => {
        const m = await k.member(orgId, 'test');
        await enrolOn({ ctx: k.ctx, env: k.env, org: { id: orgId } } as never, m.auth, {
          provider: 'google',
          expectedRevision: 0,
          credentials: k.google('888000222'),
        });
      },
    );
    const good = await withTestReceipt(async () => undefined);
    const liveOn = async (orgId: string) =>
      (
        await first<{ e: number | null }>(
          env.DB,
          "SELECT enabled_at AS e FROM wallet_provider_accounts WHERE org_id = ? AND mode = 'live' AND brand_id IS NULL",
          [orgId],
        )
      )?.e;
    // The job's own ticks decide: each sweep turns Live On for the orgs the read lists.
    await waiting();
    expect(await liveOn(good)).not.toBeNull();
    for (const o of [off, held, revoked, own]) expect(await liveOn(o)).toBeNull();
  });
});
