import { beforeEach, describe, expect, it } from 'vitest';
import { makeEnv } from '../../../../test/helpers/env.ts';
import { TEST_NOW } from '../../../../test/helpers/factories.ts';
import { STEP_UP_SECONDS } from '../../../shared/sign-in.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import { ManualClock } from '../../platform/clock.ts';
import { first, run } from '../../platform/db.ts';
import { createServiceContext, type ServiceContext } from '../../platform/service-context.ts';
import { createUser } from '../auth/account-claims.ts';
import { createSession, resolveSession } from '../auth/sessions.ts';
import { profileAccess, profileETag } from './access.ts';
import { type ProfileAccess, profileGuard } from './repo-access.ts';

let ctx: ServiceContext;
let session: SessionAuth;
let profile: ProfileAccess;
let clock: ManualClock;
async function signIn(email: string) {
  const user = await createUser(ctx, email, null);
  await run(
    ctx.env.DB,
    "INSERT INTO auth_identities(provider,subject,user_id,created_at) VALUES('pocketid',?,?,?)",
    [user.id, user.id, clock.now()],
  );
  const token = await createSession(ctx, {
    userId: user.id,
    roles: ['user'],
    amr: 'oidc',
    ipPrefix: null,
    userAgent: null,
    authTime: clock.now(),
  });
  return (await resolveSession(ctx.env, clock, token.cookieValue))!;
}
beforeEach(async () => {
  clock = new ManualClock(TEST_NOW);
  ctx = createServiceContext(await makeEnv(), { clock });
  session = await signIn(`owner-${ctx.ids.id()}@example.test`);
  profile = await profileAccess(ctx, session, true);
});
async function canEdit(s: SessionAuth = session) {
  const guard = profileGuard(s, profile, clock.now(), true);
  return (await first(ctx.env.DB, `SELECT 1 WHERE ${guard.sql}`, guard.params)) !== null;
}
describe('private profile write authority', () => {
  it('rejects a different user at the same revision after a step-up', async () => {
    const other = await signIn('other@example.test');
    const target = await profileAccess(ctx, other, true);
    expect(target.revision).toBe(profile.revision);
    expect(await profileETag(target)).not.toBe(await profileETag(profile));
    expect(await canEdit(other)).toBe(false);
    expect(await canEdit({ ...other, userId: session.userId })).toBe(false);
    expect(await canEdit()).toBe(true);
  });
  it('does not let an unlinked identity read current fields with a prior cookie', async () => {
    await run(ctx.env.DB, 'DELETE FROM auth_identities WHERE user_id=?', [session.userId]);
    await expect(profileAccess(ctx, session)).rejects.toMatchObject({
      code: 'PROFILE_UNAVAILABLE',
    });
  });
  it('rejects an intervening disable even after reactivation', async () => {
    await run(ctx.env.DB, "UPDATE users SET status='disabled' WHERE id=?", [session.userId]);
    expect(await canEdit()).toBe(false);
    await run(ctx.env.DB, "UPDATE users SET status='active' WHERE id=?", [session.userId]);
    expect(await canEdit()).toBe(false);
    expect(await profileETag(await profileAccess(ctx, session))).not.toBe(
      await profileETag(profile),
    );
  });
  it.each([
    "status='suspended', recovery_epoch=recovery_epoch+1",
    'recovery_epoch=recovery_epoch+1',
    'profile_revision=profile_revision+1',
  ])('refuses a stale edit after %s', async (change) => {
    await run(ctx.env.DB, `UPDATE people SET ${change} WHERE id=?`, [profile.id]);
    expect(await canEdit()).toBe(false);
  });
  it('requires a recent proof for the same live browser session at commit', async () => {
    expect(await canEdit({ ...session, client: 'app' })).toBe(false);
    expect(await canEdit({ ...session, amr: 'breakglass' })).toBe(false);
    expect(await canEdit({ ...session, scopeOrg: 'tenant' })).toBe(false);
    expect(await canEdit({ ...session, via: 'try' })).toBe(false);
    expect(await canEdit({ ...session, authTime: TEST_NOW + 1 })).toBe(false);
    clock.advance(STEP_UP_SECONDS * 1000 + 1);
    expect(await canEdit()).toBe(false);
    await expect(profileAccess(ctx, session)).resolves.toEqual(profile);
    await run(ctx.env.DB, 'UPDATE sessions SET revoked_at=? WHERE id_hash=?', [
      clock.now(),
      session.sessionId,
    ]);
    await expect(profileAccess(ctx, session)).rejects.toMatchObject({
      code: 'PROFILE_UNAVAILABLE',
    });
  });
});
