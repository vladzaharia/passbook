// W16-04: tenant helpers bind org and mode in SQL; another tenant's or mode's id reads as nothing.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { all, first, run } from '../../platform/db.ts';
import { getRelease } from '../templates/repo-releases.ts';
import { fixture, loyalty, restore, tokenOf } from './google-runtime-test-fixtures.ts';
import { getWalletInstance } from './instance.ts';
import { issueWalletOffer } from './offers.ts';
import { getGoogleBindingClass } from './repo-google-class.ts';
import { googlePassClassRejected } from './repo-google-class-write.ts';
import { markInstanceDirty } from './repo-google-reconcile.ts';
import { getProjectionRetirementMetadata } from './repo-projection.ts';
import { getProjectionCandidate, systemProjectionCandidate } from './repo-projection-store.ts';
import { clearSamsungCardState } from './repo-samsung-card-state.ts';

afterEach(() => {
  for (const undo of restore.splice(0).reverse()) undo();
  vi.unstubAllGlobals();
});

async function issued() {
  const { f } = await fixture(loyalty);
  await issueWalletOffer(f.kit.ctx, await tokenOf(f), 'google');
  await f.kit.settle();
  const db = f.kit.env.DB;
  const instance = await getWalletInstance(db, {
    orgId: f.pass.orgId,
    mode: f.pass.mode,
    provider: 'google',
    passId: f.pass.id,
  });
  const releaseId = instance?.identityProjectionReleaseId ?? '';
  const release = await getRelease(db, releaseId);
  if (!instance || !release?.candidateId) throw new Error('Missing instance fixture.');
  const own = { orgId: f.pass.orgId, mode: f.pass.mode };
  const otherOrg = { orgId: 'org-other', mode: f.pass.mode };
  const otherMode = {
    orgId: f.pass.orgId,
    mode: f.pass.mode === 'live' ? ('test' as const) : ('live' as const),
  };
  return { f, db, instance, releaseId, candidateId: release.candidateId, own, otherOrg, otherMode };
}

describe('wallet-provider repo scope', () => {
  it('reads a candidate and its retirement metadata only inside the owning org and mode', async () => {
    const t = await issued();
    expect(await getProjectionCandidate(t.db, t.own, t.candidateId)).not.toBeNull();
    expect(await getProjectionCandidate(t.db, t.otherOrg, t.candidateId)).toBeNull();
    expect(await getProjectionCandidate(t.db, t.otherMode, t.candidateId)).toBeNull();
    expect(await systemProjectionCandidate(t.db, t.candidateId)).not.toBeNull();
    expect(await getProjectionRetirementMetadata(t.db, t.own, t.releaseId)).not.toBeNull();
    expect(await getProjectionRetirementMetadata(t.db, t.otherOrg, t.releaseId)).toBeNull();
    expect(await getProjectionRetirementMetadata(t.db, t.otherMode, t.releaseId)).toBeNull();
  });

  it('reads a binding class and a rejected class only inside the owning org and mode', async () => {
    const t = await issued();
    expect(await getGoogleBindingClass(t.db, t.own, t.instance.id)).not.toBeNull();
    expect(await getGoogleBindingClass(t.db, t.otherOrg, t.instance.id)).toBeNull();
    expect(await getGoogleBindingClass(t.db, t.otherMode, t.instance.id)).toBeNull();
    await run(t.db, "UPDATE wallet_google_classes SET review_status = 'REJECTED'");
    const pass = (scope: { orgId: string; mode: 'live' | 'test' }) => ({
      id: t.f.pass.id,
      ...scope,
    });
    expect(await googlePassClassRejected(t.db, pass(t.own))).toBe(true);
    expect(await googlePassClassRejected(t.db, pass(t.otherOrg))).toBe(false);
    expect(await googlePassClassRejected(t.db, pass(t.otherMode))).toBe(false);
  });

  it('marks an instance dirty only for its own org and mode', async () => {
    const t = await issued();
    const dirty = () =>
      all(t.db, 'SELECT instance_id FROM wallet_provider_instance_dirty WHERE instance_id = ?', [
        t.instance.id,
      ]);
    await run(t.db, 'DELETE FROM wallet_provider_instance_dirty');
    await markInstanceDirty(t.db, { ...t.otherOrg, id: t.instance.id });
    await markInstanceDirty(t.db, { ...t.otherMode, id: t.instance.id });
    expect(await dirty()).toHaveLength(0);
    await markInstanceDirty(t.db, { ...t.own, id: t.instance.id });
    expect(await dirty()).toHaveLength(1);
    await run(t.db, 'UPDATE wallet_provider_instance_dirty SET next_attempt_at = 99');
    await markInstanceDirty(t.db, { ...t.own, id: t.instance.id });
    expect(
      await all(t.db, 'SELECT generation, next_attempt_at FROM wallet_provider_instance_dirty'),
    ).toEqual([{ generation: 2, next_attempt_at: 0 }]);
  });

  it('clears a Samsung card state only for the candidate owner', async () => {
    const t = await issued();
    const rows = () =>
      all(t.db, 'SELECT candidate_id FROM wallet_samsung_card_state WHERE candidate_id = ?', [
        t.candidateId,
      ]);
    await run(
      t.db,
      `INSERT INTO wallet_samsung_card_state (candidate_id, candidate_hash, account_id, account_epoch,
        card_type, state, testing_mode_off, verified_at, expires_at) VALUES (?, 'h', 'a', 1, 't', 'ACTIVE', 'Y', 1, 2)`,
      [t.candidateId],
    );
    await clearSamsungCardState(t.db, { ...t.otherOrg, id: t.candidateId });
    await clearSamsungCardState(t.db, { ...t.otherMode, id: t.candidateId });
    expect(await rows()).toHaveLength(1);
    await clearSamsungCardState(t.db, { ...t.own, id: t.candidateId });
    expect(await rows()).toHaveLength(0);
  });
});

describe('system run lease', () => {
  it('releaseRun leaves a non-Google run alone', async () => {
    const { f } = await fixture(loyalty);
    const db = f.kit.env.DB;
    await run(
      db,
      `INSERT INTO identity_runs (id, provider, kind, target_type, target_id, state, attempt, lease_until,
        created_at, updated_at) VALUES ('run-apple', 'apple', 'provision', 'identity', 'x', 'running', 1, 99, 1, 1)`,
    );
    const { systemReleaseRun } = await import('./repo-google-run-lease.ts');
    await systemReleaseRun(db, 'run-apple', 1);
    const row = await first<{ lease_until: number | null }>(
      db,
      "SELECT lease_until FROM identity_runs WHERE id = 'run-apple'",
    );
    expect(row?.lease_until).toBe(99);
  });
});
