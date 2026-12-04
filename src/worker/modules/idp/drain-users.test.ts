import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { rolesFromGroups } from '../auth/service.ts';
import { claim, membership, orgInvitation, standardOrg } from './access-test-fixtures.ts';
import { drainIdp } from './jobs.ts';
import { markDirty } from './repo-dirty.ts';
import { usersMemberOf } from './repo-users-member.ts';
import {
  auditActions,
  calls,
  passbookAdded,
  quietPerson,
  type Rig,
  rig,
} from './sync-test-fixtures.ts';

beforeEach(() => run(env.DB, 'DELETE FROM idp_dirty'));

const holds = (r: Rig, subject: string) => r.fake.accounts.get(subject)?.roles.has('users');

describe('drain: the users group', () => {
  it('adds an active user, records it and audits it', async () => {
    const r = await rig({ members: true });
    const p = await quietPerson(r);
    r.fake.addAccount(p.subject, { class: 'created' });
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    expect(holds(r, p.subject)).toBe(true);
    expect(await usersMemberOf(env.DB, p.subject)).toMatchObject({ user_id: p.id });
    expect(await auditActions(p.id)).toContain('idp.access_added');
  });

  it('sends nothing on a second run', async () => {
    const r = await rig({ members: true });
    const p = await quietPerson(r);
    r.fake.addAccount(p.subject, { class: 'created' });
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    const before = calls(r.fake, 'setProtectedMember');
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    expect(calls(r.fake, 'setProtectedMember')).toBe(before);
  });

  it('lets an invited person sign in: the claim adds users before any identity exists', async () => {
    const r = await rig({ members: true });
    const org = await standardOrg(r.f);
    const p = await quietPerson(r, { link: false });
    r.fake.addAccount(p.subject, { class: 'linked' });
    const invitation = await orgInvitation(r.f, org.id, p.email);
    await claim(r.f, { org: invitation }, p.subject, r.f.clock.now() + 3000);
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    expect(holds(r, p.subject)).toBe(true);
    expect(rolesFromGroups({ OIDC_USER_GROUP: 'passbook_users' }, ['passbook_users'])).toContain(
      'user',
    );
  });

  it('removes what it added when the user is disabled', async () => {
    const r = await rig({ members: true });
    const p = await quietPerson(r);
    r.fake.addAccount(p.subject, { class: 'created' });
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    await run(env.DB, "UPDATE users SET status = 'disabled' WHERE id = ?", [p.id]);
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    expect(holds(r, p.subject)).toBe(false);
    expect(await usersMemberOf(env.DB, p.subject)).toBeNull();
  });

  it('never removes a member added in Polaris ID', async () => {
    const r = await rig({ members: true });
    const p = await quietPerson(r);
    passbookAdded(r, p.subject, [], { class: 'linked' });
    r.fake.accounts.get(p.subject)?.roles.add('users');
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    expect(await usersMemberOf(env.DB, p.subject)).toBeNull();
    await run(env.DB, "UPDATE users SET status = 'disabled' WHERE id = ?", [p.id]);
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    expect(holds(r, p.subject)).toBe(true);
  });

  it('does not put back a member the owner took out', async () => {
    const r = await rig({ members: true });
    const org = await standardOrg(r.f);
    const p = await quietPerson(r);
    await membership(r.f, org.id, p);
    r.fake.addAccount(p.subject, { class: 'created' });
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    r.fake.accounts.get(p.subject)?.roles.delete('users');
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    expect(holds(r, p.subject)).toBe(false);
  });

  it('writes nothing in a dry run', async () => {
    const r = await rig({ members: true, mode: 'dry_run' });
    const p = await quietPerson(r);
    r.fake.addAccount(p.subject, { class: 'created' });
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    expect(holds(r, p.subject)).toBe(false);
    expect(await usersMemberOf(env.DB, p.subject)).toBeNull();
  });
});
