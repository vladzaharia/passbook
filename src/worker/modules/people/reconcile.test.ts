import { beforeEach, describe, expect, it } from 'vitest';
import { makeEnv } from '../../../../test/helpers/env.ts';
import { TEST_NOW } from '../../../../test/helpers/factories.ts';
import { ManualClock } from '../../platform/clock.ts';
import { all, batch, first, run } from '../../platform/db.ts';
import { createServiceContext, type ServiceContext } from '../../platform/service-context.ts';
import { createUser } from '../auth/account-claims.ts';
import { signInBreakglass } from '../auth/breakglass-service.ts';
import { addUserEmail, insertUserStmt } from '../auth/repo.ts';
import { reconcilePeople } from './jobs.ts';
import { applyAccountPage, readAccountPage } from './repo-reconcile.ts';

let ctx: ServiceContext;
let clock: ManualClock;
const account = (id: string) =>
  insertUserStmt(ctx.env.DB, {
    id,
    email: `${id}@example.test`,
    name: 'Private source',
    now: TEST_NOW,
  });
const profile = (userId: string) =>
  first<{ id: string; recovery_epoch: number; status: string }>(
    ctx.env.DB,
    'SELECT id, recovery_epoch, status FROM people WHERE user_id = ?',
    [userId],
  );
const day = 86_400_000;
beforeEach(async () => {
  clock = new ManualClock(TEST_NOW);
  ctx = createServiceContext(await makeEnv(), { clock });
  await run(
    ctx.env.DB,
    "UPDATE people_reconciliation SET next_at=0, after_user_id='', revision=revision+1",
  );
});

describe('reconciling account anchors', () => {
  it('advances by stable ID, rejects stale pages and catches a late restoration on the next pass', async () => {
    const db = ctx.env.DB;
    const ids = Array.from({ length: 55 }, (_, i) => `member-${String(i).padStart(2, '0')}`);
    await batch(db, ids.map(account));
    await addUserEmail(db, 'one@example.test', ids[0]!, 'oidc', TEST_NOW);
    await addUserEmail(db, 'two@example.test', ids[0]!, 'magic_link', TEST_NOW);
    const firstPage = await readAccountPage(ctx);
    expect(firstPage?.accounts.length).toBe(50);
    const concurrent = await createUser(ctx, 'concurrent@example.test', null);
    const original = await profile(concurrent.id);
    const page = await applyAccountPage(ctx, firstPage!);
    expect(page?.complete).toBe(false);
    expect(await applyAccountPage(ctx, firstPage!)).toBeNull();
    await account('behind').run();
    await reconcilePeople(ctx);
    expect(await readAccountPage(ctx)).toBeNull();
    expect(await profile('behind')).toBeNull();
    expect(await profile(concurrent.id)).toEqual(original);
    const anchors = () =>
      all(db, "SELECT id,user_id FROM people WHERE user_id LIKE 'member-%' ORDER BY user_id");
    const once = await anchors();
    expect(once).toHaveLength(ids.length);
    clock.advance(day);
    await reconcilePeople(ctx);
    await reconcilePeople(ctx);
    expect(await profile('behind')).toBeTruthy();
    expect(await anchors()).toEqual(once);
  });

  it('resumes the same accounts after a failed batch and preserves the existing anchor', async () => {
    const db = ctx.env.DB;
    const existing = await createUser(ctx, 'existing-profile@example.test', 'Source name');
    const original = await profile(existing.id);
    await batch(db, [account('resume-one'), account('resume-two')]);
    // Earlier tests in the same worker have populated the first full page.
    await run(db, "UPDATE people_reconciliation SET after_user_id='resume-'");
    const page = await readAccountPage(ctx);
    expect(page?.accounts.map((row) => row.id)).toEqual(
      expect.arrayContaining(['resume-one', 'resume-two']),
    );
    await run(
      db,
      `CREATE TRIGGER fail_resume BEFORE INSERT ON people WHEN NEW.user_id='resume-two'
       BEGIN SELECT RAISE(ABORT, 'failed second profile'); END`,
    );
    try {
      await expect(applyAccountPage(ctx, page!)).rejects.toThrow(/failed second profile/);
      expect(await profile('resume-one')).toBeNull();
      expect(await profile('resume-two')).toBeNull();
      expect(await readAccountPage(ctx)).toEqual(page);
    } finally {
      await run(db, 'DROP TRIGGER fail_resume');
    }
    await reconcilePeople(ctx);
    const firstRun = await all(
      db,
      "SELECT id,user_id,profile_revision FROM people WHERE user_id IN ('resume-one','resume-two') ORDER BY user_id",
    );
    expect(firstRun).toMatchObject([
      { user_id: 'resume-one', profile_revision: 0 },
      { user_id: 'resume-two', profile_revision: 0 },
    ]);
    expect(await profile(existing.id)).toEqual(original);
    expect(
      await first(
        db,
        "SELECT 1 FROM person_fields WHERE person_id IN (SELECT id FROM people WHERE user_id IN ('resume-one','resume-two'))",
      ),
    ).toBeNull();
    clock.advance(day);
    await reconcilePeople(ctx);
    expect(
      await all(
        db,
        "SELECT id,user_id,profile_revision FROM people WHERE user_id IN ('resume-one','resume-two') ORDER BY user_id",
      ),
    ).toEqual(firstRun);
  });

  it('rechecks closure and disable at the insert and leaves break-glass outside the profile table', async () => {
    const db = ctx.env.DB;
    await batch(db, [account('closed'), account('disabled')]);
    const emergency = await signInBreakglass(ctx, {
      ipPrefix: null,
      userAgent: null,
      bindingHash: 'c'.repeat(64),
    });
    const page = await readAccountPage(ctx);
    await run(db, "DELETE FROM users WHERE id='closed'");
    await run(db, "UPDATE users SET status='disabled' WHERE id='disabled'");
    await applyAccountPage(ctx, page!);
    for (const key of ['disabled', 'closed', emergency.userId])
      expect(await profile(key)).toBeNull();
    const stale = await readAccountPage(ctx);
    await run(db, "UPDATE users SET status='active' WHERE id='disabled'");
    if (stale) expect(await applyAccountPage(ctx, stale)).toBeNull();
    await reconcilePeople(ctx);
    expect(await profile('disabled')).toBeTruthy();
    expect(await profile(emergency.userId)).toBeNull();
  });

  it('invalidates old grants across disable, recovery address removal and reactivation', async () => {
    const db = ctx.env.DB;
    const user = await createUser(ctx, 'epoch@example.test', null);
    const initial = await profile(user.id);
    await run(db, "UPDATE users SET status='disabled' WHERE id=?", [user.id]);
    await run(db, "UPDATE users SET status='active' WHERE id=?", [user.id]);
    expect((await profile(user.id))?.recovery_epoch).toBe(initial!.recovery_epoch + 2);
    await addUserEmail(db, 'extra@example.test', user.id, 'magic_link', TEST_NOW);
    await run(db, "DELETE FROM user_emails WHERE email='extra@example.test'");
    expect((await profile(user.id))?.recovery_epoch).toBe(initial!.recovery_epoch + 3);
    await expect(
      run(db, 'UPDATE people SET recovery_epoch = 1 WHERE user_id = ?', [user.id]),
    ).rejects.toThrow(/invalid revision/);
  });

  it('keeps an erased anchor until its account is deleted and cannot restore it on the next pass', async () => {
    const db = ctx.env.DB;
    const user = await createUser(ctx, 'erase@example.test', null);
    await run(
      db,
      "UPDATE people SET status='erased', recovery_epoch=recovery_epoch+1 WHERE user_id=?",
      [user.id],
    );
    await expect(run(db, 'DELETE FROM people WHERE user_id=?', [user.id])).rejects.toThrow(
      /erase the profile/,
    );
    await expect(
      run(
        db,
        "UPDATE people SET status='active', recovery_epoch=recovery_epoch+1 WHERE user_id=?",
        [user.id],
      ),
    ).rejects.toThrow(/invalid revision/);
    await reconcilePeople(ctx);
    expect((await profile(user.id))?.status).toBe('erased');
    await run(db, 'DELETE FROM users WHERE id=?', [user.id]);
    expect(await profile(user.id)).toBeNull();
  });
});
