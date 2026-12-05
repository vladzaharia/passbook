import { describe, expect, it } from 'vitest';
import { makeEnv } from '../../../../test/helpers/env.ts';
import { first } from '../../platform/db.ts';
import { finishRun, insertRun, parkRun, patchRunRef } from '../identities/repo-runs.ts';
import { renewRunLease, systemClaimRun, systemReleaseRun } from './repo-google-run-lease.ts';

async function seed() {
  const env = await makeEnv();
  const id = crypto.randomUUID();
  await insertRun(env.DB, {
    id,
    provider: 'google',
    orgId: null,
    kind: 'rotate',
    targetType: 'wallet_credential',
    targetId: crypto.randomUUID(),
    createdBy: null,
    ref: {},
    now: 1_000,
  });
  return { db: env.DB, id };
}
const row = (db: D1Database, id: string) =>
  first<{ state: string; attempt: number; lease_until: number | null; external_ref: string }>(
    db,
    'SELECT state, attempt, lease_until, external_ref FROM identity_runs WHERE id = ?',
    [id],
  );

describe('Google run lease', () => {
  it('lets only the claim holder release, renew, patch, park and finish the run', async () => {
    const { db, id } = await seed();
    const first1 = await systemClaimRun(db, id, 1_000, 500);
    if (typeof first1 === 'string') throw new Error('not claimed');
    expect(await systemClaimRun(db, id, 1_100, 500)).toBe('busy');
    // A later job claims once the lease ran out; the first holder is now stale.
    const second = await systemClaimRun(db, id, 2_000, 500);
    if (typeof second === 'string') throw new Error('not claimed');
    expect(second.attempt).toBe(first1.attempt + 1);

    await systemReleaseRun(db, id, first1.attempt);
    expect((await row(db, id))?.lease_until).toBe(2_500);
    expect(await renewRunLease(db, id, first1.attempt, 9_000)).toBe(false);
    await patchRunRef(db, id, { stale: true }, 2_100, undefined, first1.attempt);
    expect(await parkRun(db, id, 'old_key_held', 2_100, first1.attempt)).toBe(false);
    expect(await finishRun(db, id, 'failed', 'STALE', 2_100, first1.attempt)).toBe(false);
    expect(await row(db, id)).toMatchObject({ state: 'running', external_ref: '{}' });

    expect(await renewRunLease(db, id, second.attempt, 9_000)).toBe(true);
    await patchRunRef(db, id, { live: true }, 2_200, undefined, second.attempt);
    expect(await parkRun(db, id, 'old_key_held', 2_300, second.attempt)).toBe(true);
    expect(await row(db, id)).toMatchObject({ state: 'waiting' });
    expect(await finishRun(db, id, 'succeeded', null, 2_400, second.attempt)).toBe(true);
    expect(await row(db, id)).toMatchObject({ state: 'succeeded' });
  });
});
