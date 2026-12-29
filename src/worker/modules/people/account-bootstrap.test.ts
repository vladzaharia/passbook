import { beforeEach, describe, expect, it } from 'vitest';
import { makeEnv } from '../../../../test/helpers/env.ts';
import { TEST_NOW } from '../../../../test/helpers/factories.ts';
import { ManualClock } from '../../platform/clock.ts';
import { all, first, run } from '../../platform/db.ts';
import { createServiceContext, type ServiceContext } from '../../platform/service-context.ts';
import { accountProvenByMail, createUser } from '../auth/account-claims.ts';
import { signInBreakglass } from '../auth/breakglass-service.ts';
import { findUserByPrimaryEmail } from '../auth/repo.ts';

let ctx: ServiceContext;
beforeEach(async () => {
  ctx = createServiceContext(await makeEnv(), { clock: new ManualClock(TEST_NOW) });
});
const profiles = (userId: string) =>
  all(ctx.env.DB, 'SELECT * FROM people WHERE user_id = ?', [userId]);

describe('private account bootstrap', () => {
  it('creates exactly one empty profile without copying sign-in details or inviting the user', async () => {
    const user = await createUser(ctx, 'new-profile@example.test', 'Source name');
    expect(user.last_roles).toBe('[]');
    expect(await profiles(user.id)).toEqual([
      {
        id: expect.stringMatching(
          /^[\da-f]{8}-[\da-f]{4}-7[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/,
        ),
        user_id: user.id,
        status: 'active',
        recovery_epoch: 1,
        profile_revision: 0,
        created_at: TEST_NOW,
        updated_at: TEST_NOW,
      },
    ]);
    expect(
      await first(ctx.env.DB, 'SELECT 1 FROM sessions WHERE user_id = ?', [user.id]),
    ).toBeNull();
  });

  it('never adopts the winner when a second account claims the same address', async () => {
    const email = 'race-profile@example.test';
    const results = await Promise.allSettled([
      createUser(ctx, email, 'First'),
      createUser(ctx, email, 'Second'),
    ]);
    const user = await findUserByPrimaryEmail(ctx.env.DB, email);
    expect(user).toBeTruthy();
    expect(results.filter((r) => r.status === 'fulfilled')).toEqual([
      { status: 'fulfilled', value: expect.objectContaining({ id: user?.id }) },
    ]);
    expect(results.filter((r) => r.status === 'rejected')).toEqual([
      { status: 'rejected', reason: expect.objectContaining({ code: 'EMAIL_CONFLICT' }) },
    ]);
    expect(await profiles(user!.id)).toHaveLength(1);
    expect(
      await first(
        ctx.env.DB,
        'SELECT 1 FROM people p LEFT JOIN users u ON u.id = p.user_id WHERE u.id IS NULL',
      ),
    ).toBeNull();
  });

  it('rolls back the account if creating the profile fails', async () => {
    const email = 'abort-profile@example.test';
    const db = ctx.env.DB;
    await run(
      db,
      `CREATE TRIGGER fail_profile BEFORE INSERT ON people
      BEGIN SELECT RAISE(ABORT, 'profile failure'); END`,
    );
    try {
      await expect(createUser(ctx, email, null)).rejects.toThrow(/profile failure/);
      expect(await findUserByPrimaryEmail(db, email)).toBeNull();
    } finally {
      await run(db, 'DROP TRIGGER fail_profile');
    }
    const restored = await createUser(ctx, email, 'Source only');
    expect(await profiles(restored.id)).toHaveLength(1);
    expect(
      await first(
        db,
        'SELECT 1 FROM person_fields WHERE person_id IN (SELECT id FROM people WHERE user_id=?)',
        [restored.id],
      ),
    ).toBeNull();
  });

  it('keeps account creation and a concurrent mail claim separate through retry', async () => {
    const email = 'mixed-claim@example.test';
    const results = await Promise.allSettled([
      createUser(ctx, email, 'Issuer source'),
      accountProvenByMail(ctx, email, {}),
    ]);
    for (const r of results)
      if (r.status === 'rejected') expect(r.reason).toMatchObject({ code: 'EMAIL_CONFLICT' });
    const owner = await accountProvenByMail(ctx, email, {});
    const verified = await first<{ user_id: string }>(
      ctx.env.DB,
      'SELECT user_id FROM user_emails WHERE email=?',
      [email],
    );
    expect(verified?.user_id).toBe(owner.id);
    if (results[1].status === 'fulfilled') expect(results[1].value.id).toBe(owner.id);
    for (const r of results)
      if (r.status === 'fulfilled') {
        const anchors = await profiles(r.value.id);
        expect(anchors).toHaveLength(1);
        expect(anchors[0]).toMatchObject({ user_id: r.value.id, profile_revision: 0 });
      }
    expect(await profiles(owner.id)).toHaveLength(1);
    expect(
      await first(
        ctx.env.DB,
        'SELECT 1 FROM person_fields WHERE person_id IN (SELECT id FROM people WHERE user_id=?)',
        [owner.id],
      ),
    ).toBeNull();
    expect(
      await first(
        ctx.env.DB,
        'SELECT 1 FROM people p LEFT JOIN users u ON u.id=p.user_id WHERE u.id IS NULL',
      ),
    ).toBeNull();
  });

  it('leaves the same private profile intact at the next email sign-in', async () => {
    const email = 'repeat-profile@example.test';
    const user = await accountProvenByMail(ctx, email, {});
    const original = await profiles(user.id);
    expect(original).toHaveLength(1);
    expect((await accountProvenByMail(ctx, email, {})).id).toBe(user.id);
    expect(await profiles(user.id)).toEqual(original);
  });

  it('forbids changing either permanent identifier and a second profile for the same user', async () => {
    const user = await createUser(ctx, 'fixed-profile@example.test', null);
    const db = ctx.env.DB;
    await expect(
      run(db, 'UPDATE people SET user_id = ? WHERE user_id = ?', [ctx.ids.id(), user.id]),
    ).rejects.toThrow(/immutable/);
    await expect(
      run(db, 'UPDATE people SET id = ? WHERE user_id = ?', [ctx.ids.id(), user.id]),
    ).rejects.toThrow(/immutable/);
    await expect(
      run(db, 'INSERT INTO people (id, user_id, created_at, updated_at) VALUES (?, ?, ?, ?)', [
        ctx.ids.id(),
        user.id,
        TEST_NOW,
        TEST_NOW,
      ]),
    ).rejects.toThrow(/UNIQUE/);
    expect(await profiles(user.id)).toHaveLength(1);
  });

  it('does not create a personal record for the emergency administrator', async () => {
    const result = await signInBreakglass(ctx, {
      ipPrefix: null,
      userAgent: null,
      bindingHash: 'b'.repeat(64),
    });
    expect(await profiles(result.userId)).toEqual([]);
  });
});
