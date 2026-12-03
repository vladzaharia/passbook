import { afterEach, describe, expect, it, vi } from 'vitest';
import { drainIdp, reconcileIdp } from './jobs.ts';
import { sweepRevocations } from './scim-effects.ts';
import { mirror, off, ownerOff, pushed } from './scim-effects-test-fixtures.ts';
import { type ScimApp, scim, scimRig } from './scim-test-fixtures.ts';
import { calls, liveSessions, quietPerson, session } from './sync-test-fixtures.ts';

afterEach(() => vi.restoreAllMocks());

const unsafe = (s: ScimApp) => {
  const real = s.r.fake.health.bind(s.r.fake);
  s.r.fake.health = async () => ({ ...(await real()), ok: false, unsafe: ['x'] });
};

/** A linked person who signed in as platform admin, with an admin session, whose account is then switched off. */
async function offAdmin(s: ScimApp) {
  const p = await quietPerson(s.r, { lastRoles: ['admin'] });
  s.r.fake.addAccount(p.subject, { roles: ['platform_admin'] });
  const adminSession = await session(s.r, p.id, ['user', 'admin']);
  const made = await scim(s, 'POST', '/Users', { externalId: p.subject });
  ownerOff(s, p);
  return { p, adminSession, scimId: made.body.id as string };
}

describe('frozen and unsafe together', () => {
  it('the minute sweep ends nothing and looks nothing up', async () => {
    const s = await scimRig();
    const { p, live, link, scimId } = await pushed(s);
    ownerOff(s, p);
    const real = s.r.fake.lookup;
    s.r.fake.lookup = async () => {
      throw new Error('IDP_UPSTREAM: down');
    };
    await off(s, scimId, p);
    s.r.fake.lookup = real;
    s.r.fake.frozen = true;
    unsafe(s);
    s.r.f.clock.advance(11 * 60_000);
    const lookups = calls(s.r.fake, 'lookup');
    await drainIdp(s.r.ctx);
    expect(calls(s.r.fake, 'lookup')).toBe(lookups);
    expect(await liveSessions(p.id)).toEqual([...live, link].sort());
    expect(await mirror(scimId)).toMatchObject({ revoke_pending: 1 });
  });

  it('the push path ends nothing and looks nothing up', async () => {
    const s = await scimRig();
    const { p, live, link, scimId } = await pushed(s);
    ownerOff(s, p);
    s.r.fake.frozen = true;
    unsafe(s);
    const lookups = calls(s.r.fake, 'lookup');
    await off(s, scimId, p);
    expect(calls(s.r.fake, 'lookup')).toBe(lookups);
    expect(await liveSessions(p.id)).toEqual([...live, link].sort());
    expect(await mirror(scimId)).toMatchObject({ revoke_pending: 1 });
  });
});

describe('frozen: admin endings wait for the thaw', () => {
  it('ends an ordinary user and leaves an admin, in the push', async () => {
    const s = await scimRig();
    s.r.fake.frozen = true;
    const user = await pushed(s);
    ownerOff(s, user.p);
    await off(s, user.scimId, user.p);
    expect(await liveSessions(user.p.id)).toEqual([user.link]);
    const a = await offAdmin(s);
    await off(s, a.scimId, a.p);
    expect(await liveSessions(a.p.id)).toEqual([a.adminSession]);
    expect(await mirror(a.scimId)).toMatchObject({ revoke_pending: 1 });
    expect(s.r.fake.writes).toBe(0);
  });

  it('the minute sweep ends the user and holds the admin, and the thaw ends the admin', async () => {
    const s = await scimRig();
    const user = await pushed(s);
    const a = await offAdmin(s);
    const real = s.r.fake.lookup;
    s.r.fake.lookup = async () => {
      throw new Error('IDP_UPSTREAM: down');
    };
    ownerOff(s, user.p);
    await off(s, user.scimId, user.p);
    await off(s, a.scimId, a.p);
    s.r.fake.lookup = real;
    s.r.fake.frozen = true;
    s.r.f.clock.advance(11 * 60_000);
    await drainIdp(s.r.ctx);
    expect(await liveSessions(user.p.id)).toEqual([user.link]);
    expect(await liveSessions(a.p.id)).toEqual([a.adminSession]);
    s.r.fake.frozen = false;
    s.r.f.clock.advance(11 * 60_000);
    await drainIdp(s.r.ctx);
    expect(await liveSessions(a.p.id)).toEqual([]);
    expect(await mirror(a.scimId)).toMatchObject({ revoke_pending: 0 });
  });
});

describe('frozen: a group removal for an admin', () => {
  it('leaves the sessions, and the reconcile after the thaw ends them', async () => {
    const s = await scimRig();
    const p = await quietPerson(s.r, { lastRoles: ['admin'] });
    s.r.fake.addAccount(p.subject);
    s.r.fake.addAccount('keeper-sub', { roles: ['platform_admin'], isAdmin: true });
    const adminSession = await session(s.r, p.id, ['user', 'admin']);
    const member = (await scim(s, 'POST', '/Users', { externalId: p.subject })).body.id;
    const made = await scim(s, 'POST', '/Groups', {
      externalId: 'grp-1',
      members: [{ value: member }],
    });
    s.r.fake.frozen = true;
    await scim(s, 'PUT', `/Groups/${made.body.id}`, { externalId: 'grp-1', members: [] });
    expect(await liveSessions(p.id)).toEqual([adminSession]);
    s.r.fake.frozen = false;
    await reconcileIdp(s.r.ctx);
    expect(await liveSessions(p.id)).toEqual([]);
  });
});

describe('dry run keeps admin endings', () => {
  it('ends the admin after a lookup', async () => {
    const s = await scimRig({ mode: 'dry_run' });
    const a = await offAdmin(s);
    await off(s, a.scimId, a.p);
    expect(await liveSessions(a.p.id)).toEqual([]);
    await sweepRevocations(s.r.ctx, 'held');
    expect(s.r.fake.writes).toBe(0);
  });
});
