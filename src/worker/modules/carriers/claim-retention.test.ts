import { expect, it } from 'vitest';
import { restrictedWriteRefusal } from '../../platform/authority-tables.ts';
import { first, run } from '../../platform/db.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { expireVisits } from '../people/repo-visit-retention.ts';
import { sharedFixture } from './verify-presentation-test-fixtures.ts';

it('holds only the targeted proof, then retires abandoned stock when the hold is lifted', async () => {
  const f = await sharedFixture();
  await f.register();
  await f.paired();
  const proof = () => first(f.db, 'SELECT id FROM shared_sun_claims WHERE media_id=?', [f.mediaId]);
  const claim = await proof();
  expect(claim).toBeTruthy();
  const job = createJobContext(f.ctx.env, 'photos.retention', { clock: f.clock });
  const purge = () => expireVisits(job, f.clock.now());
  await purge();
  expect(await proof()).toEqual(claim);
  const hold = f.ctx.ids.id();
  await run(
    f.db,
    `INSERT INTO retention_holds (id,org_id,pass_id,placed_by_kind,placed_by,reason,created_at)
    SELECT ?,org_id,pass_id,'platform','local','retention check',? FROM shared_sun_claims WHERE media_id=?`,
    [hold, f.clock.now(), f.mediaId],
  );
  f.clock.advance(300001);
  await purge();
  expect(await proof()).toEqual(claim);
  await run(f.db, "UPDATE retention_holds SET released_at=?,released_by='local' WHERE id=?", [
    f.clock.now(),
    hold,
  ]);
  await purge();
  expect(await proof()).toBeNull();
  expect(await first(f.db, 'SELECT state FROM shared_sun_media WHERE id=?', [f.mediaId])).toEqual({
    state: 'lost',
  });
  await expect(f.assign()).rejects.toThrow();
});

it('retention cannot create a new handoff or consent', () => {
  for (const table of ['shared_sun_claims', 'profile_decisions', 'profile_review_attempts']) {
    expect(restrictedWriteRefusal(table, 'platform.job.profile.retention', 'insert')).toBeTruthy();
  }
});
