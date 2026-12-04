import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { rolesFromGroups } from '../auth/service.ts';
import { claim, membership, orgInvitation, standardOrg } from './access-test-fixtures.ts';
import { drainIdp } from './jobs.ts';
import { markDirty } from './repo-dirty.ts';
import { recordUsersPending, setUsersState, usersMemberOf } from './repo-users-member.ts';
import {
  auditActions,
  calls,
  dirtyRow,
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

  it('a health without features still drains, with the users step off', async () => {
    const r = await rig({ members: 'absent' });
    const p = await quietPerson(r);
    r.fake.addAccount(p.subject, { class: 'created' });
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    expect(calls(r.fake, 'setProtectedMember')).toBe(0);
    expect(holds(r, p.subject)).toBe(false);
  });

  it('makes no users write when the binding does not report members', async () => {
    const r = await rig({ members: false });
    const p = await quietPerson(r);
    r.fake.addAccount(p.subject, { class: 'created' });
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    expect(calls(r.fake, 'setProtectedMember')).toBe(0);
  });

  it('disables the account even when the users removal is frozen, and tries again later', async () => {
    const r = await rig({ members: true });
    const p = await quietPerson(r);
    r.fake.addAccount(p.subject, { class: 'created' });
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    await run(env.DB, "UPDATE users SET status = 'disabled' WHERE id = ?", [p.id]);
    await markDirty(env.DB, p.subject);
    r.fake.failNext('IDP_FROZEN', 'setProtectedMember');
    await drainIdp(r.ctx);
    expect(r.fake.accounts.get(p.subject)?.disabled).toBe(true);
    expect(holds(r, p.subject)).toBe(true);
    expect(await usersMemberOf(env.DB, p.subject)).not.toBeNull();
    expect(await dirtyRow(p.subject)).not.toBeNull();
    await drainIdp(r.ctx);
    expect(holds(r, p.subject)).toBe(false);
    expect(await dirtyRow(p.subject)).toBeNull();
  });

  it('a dry-run reply to a removal is not a refusal', async () => {
    // Health reports live, then the binding answers dry mid-run.
    const r = await rig({ members: true });
    const p = await quietPerson(r);
    r.fake.addAccount(p.subject, { class: 'created' });
    r.fake.accounts.get(p.subject)?.roles.add('users');
    r.fake.setProtectedMember = async () => ({ result: 'removed', dryRun: true });
    await recordUsersPending(env.DB, p.subject, p.id, 1);
    await setUsersState(env.DB, p.subject, 'confirmed');
    await run(env.DB, "UPDATE users SET status = 'disabled' WHERE id = ?", [p.id]);
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    expect(await usersMemberOf(env.DB, p.subject)).toMatchObject({
      state: 'confirmed',
      refused_at: null,
    });
  });

  it('a dry reply to an add leaves no row, so a later external member is not claimed', async () => {
    const r = await rig({ members: true });
    const p = await quietPerson(r);
    r.fake.addAccount(p.subject, { class: 'created' });
    const add = r.fake.setProtectedMember.bind(r.fake);
    r.fake.setProtectedMember = async () => ({ result: 'added', dryRun: true });
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    expect(await usersMemberOf(env.DB, p.subject)).toBeNull();
    r.fake.setProtectedMember = add;
    r.fake.accounts.get(p.subject)?.roles.add('users');
    await run(env.DB, "UPDATE users SET status = 'disabled' WHERE id = ?", [p.id]);
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    expect(holds(r, p.subject)).toBe(true);
  });

  it('confirms a pending row when the add answers already (stale lookup)', async () => {
    const r = await rig({ members: true });
    const p = await quietPerson(r);
    r.fake.addAccount(p.subject, { class: 'created' });
    r.fake.accounts.get(p.subject)?.roles.add('users');
    await recordUsersPending(env.DB, p.subject, p.id, 1);
    const lookup = r.fake.lookup.bind(r.fake);
    r.fake.lookup = async (...args) => {
      const out = await lookup(...args);
      return { ...out, roles: out.roles.filter((x) => x !== 'users') };
    };
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    expect(await usersMemberOf(env.DB, p.subject)).toMatchObject({ state: 'confirmed' });
  });

  it('counts a pending row whose member is present as ours, after a crash between add and record', async () => {
    const r = await rig({ members: true });
    const p = await quietPerson(r);
    r.fake.addAccount(p.subject, { class: 'created' });
    r.fake.accounts.get(p.subject)?.roles.add('users');
    await recordUsersPending(env.DB, p.subject, p.id, 1);
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    expect(await usersMemberOf(env.DB, p.subject)).toMatchObject({ state: 'confirmed' });
    await run(env.DB, "UPDATE users SET status = 'disabled' WHERE id = ?", [p.id]);
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    expect(holds(r, p.subject)).toBe(false);
  });

  it('adds again when a pending row has no member (the add never landed)', async () => {
    const r = await rig({ members: true });
    const p = await quietPerson(r);
    r.fake.addAccount(p.subject, { class: 'created' });
    await recordUsersPending(env.DB, p.subject, p.id, 1);
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    expect(holds(r, p.subject)).toBe(true);
    expect(await usersMemberOf(env.DB, p.subject)).toMatchObject({ state: 'confirmed' });
  });

  it('fills in the user once the invited subject has one', async () => {
    const r = await rig({ members: true });
    const org = await standardOrg(r.f);
    const p = await quietPerson(r, { link: false });
    r.fake.addAccount(p.subject, { class: 'linked' });
    const invitation = await orgInvitation(r.f, org.id, p.email);
    await claim(r.f, { org: invitation }, p.subject, r.f.clock.now() + 3000);
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    expect((await usersMemberOf(env.DB, p.subject))?.user_id).toBeNull();
    await run(
      env.DB,
      "INSERT INTO auth_identities (provider, subject, user_id, created_at) VALUES ('pocketid', ?, ?, ?)",
      [p.subject, p.id, r.f.clock.now()],
    );
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    expect((await usersMemberOf(env.DB, p.subject))?.user_id).toBe(p.id);
  });

  it('removes the member when an unused claim expires', async () => {
    const r = await rig({ members: true });
    const org = await standardOrg(r.f);
    const p = await quietPerson(r, { link: false });
    r.fake.addAccount(p.subject, { class: 'linked' });
    const invitation = await orgInvitation(r.f, org.id, p.email);
    await claim(r.f, { org: invitation }, p.subject, r.f.clock.now() + 3000);
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    expect(holds(r, p.subject)).toBe(true);
    r.f.clock.advance(10_000);
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    expect(holds(r, p.subject)).toBe(false);
    expect(await usersMemberOf(env.DB, p.subject)).toBeNull();
  });

  it('after the owner takes our member out, a later re-add in Polaris ID is external', async () => {
    const r = await rig({ members: true });
    const p = await quietPerson(r);
    r.fake.addAccount(p.subject, { class: 'created' });
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    r.fake.accounts.get(p.subject)?.roles.delete('users');
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    expect(await usersMemberOf(env.DB, p.subject)).toMatchObject({ state: 'declined' });
    r.fake.accounts.get(p.subject)?.roles.add('users');
    await run(env.DB, "UPDATE users SET status = 'disabled' WHERE id = ?", [p.id]);
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    expect(holds(r, p.subject)).toBe(true);
    expect(await usersMemberOf(env.DB, p.subject)).toBeNull();
  });

  it('does not retry a removal Polaris ID refused', async () => {
    const r = await rig({ members: true });
    const p = await quietPerson(r);
    r.fake.addAccount(p.subject, { class: 'created' });
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    await run(env.DB, "UPDATE users SET status = 'disabled' WHERE id = ?", [p.id]);
    await markDirty(env.DB, p.subject);
    r.fake.failNext('IDP_REFUSED', 'setProtectedMember');
    await drainIdp(r.ctx);
    const after = calls(r.fake, 'setProtectedMember');
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    expect(calls(r.fake, 'setProtectedMember')).toBe(after);
    expect(
      r.logs.filter((l) => l.event === 'idp.users_refused' || l.msg === 'idp.users_refused'),
    ).toHaveLength(1);
  });
});
