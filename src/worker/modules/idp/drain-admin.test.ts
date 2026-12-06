import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { drainIdp } from './jobs.ts';
import { markDirty } from './repo-dirty.ts';
import { quietPerson, type Rig, rig } from './sync-test-fixtures.ts';

beforeEach(() => run(env.DB, 'DELETE FROM idp_dirty'));

const ALL = ['beta', 'console', 'developer', 'personal', 'staff', 'support'];
const held = (r: Rig, subject: string) =>
  [...(r.fake.accounts.get(subject)?.roles ?? [])].filter((x) => x !== 'users').sort();

async function adminAccount() {
  const r = await rig({ members: true });
  const p = await quietPerson(r, { lastRoles: ['admin'] });
  r.fake.addAccount(p.subject, { class: 'linked' });
  await run(
    env.DB,
    "INSERT INTO platform_role_grants (id, user_id, role, granted_by, created_at) VALUES (?, ?, 'platform_admin', ?, ?)",
    [r.f.ids.id(), p.id, p.id, r.f.clock.now()],
  );
  return { r, p };
}

describe('drain: platform admin roles', () => {
  it('adds every role for an admin', async () => {
    const { r, p } = await adminAccount();
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    expect(held(r, p.subject)).toEqual(ALL);
  });

  it('removes what it added when the admin grant is revoked', async () => {
    const { r, p } = await adminAccount();
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    await run(env.DB, 'UPDATE platform_role_grants SET revoked_at = ?, revoked_by = ?', [
      r.f.clock.now(),
      p.id,
    ]);
    await run(env.DB, 'UPDATE users SET last_roles = ? WHERE id = ?', ['["user"]', p.id]);
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    expect(held(r, p.subject)).toEqual([]);
  });

  it('removes them when the admin is disabled', async () => {
    const { r, p } = await adminAccount();
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    await run(env.DB, "UPDATE users SET status = 'disabled' WHERE id = ?", [p.id]);
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    expect(held(r, p.subject)).toEqual([]);
  });
});
