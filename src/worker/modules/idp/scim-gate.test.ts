import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { all } from '../../platform/db.ts';
import { claim, orgInvitation, standardOrg } from './access-test-fixtures.ts';
import { drainIdp } from './jobs.ts';
import { markDirty } from './repo-dirty.ts';
import { sweepRevocations } from './scim-effects.ts';
import { mirror, off, ownerOff, pushed } from './scim-effects-test-fixtures.ts';
import { type ScimApp, scim, scimRig } from './scim-test-fixtures.ts';
import { calls, dirtyRow, liveSessions, quietPerson } from './sync-test-fixtures.ts';

afterEach(() => vi.restoreAllMocks());

/** Ways the gate reads `off`: Polaris ID judged the config unsafe, or the binding does not answer. */
const refusals = {
  unsafe: (s: ScimApp) => {
    const real = s.r.fake.health.bind(s.r.fake);
    s.r.fake.health = async () => ({ ...(await real()), ok: false, unsafe: ['x'] });
  },
  unavailable: (s: ScimApp) => {
    s.r.fake.health = async () => {
      throw new Error('IDP_UPSTREAM: down');
    };
  },
} as const;

describe('SCIM effects: an off gate refuses every revocation', () => {
  for (const [name, refuse] of Object.entries(refusals)) {
    it(`userDeactivated looks nothing up and keeps the revocation owed (${name})`, async () => {
      const s = await scimRig();
      const { p, live, link, scimId } = await pushed(s);
      ownerOff(s, p);
      refuse(s);
      const lookups = calls(s.r.fake, 'lookup');
      await off(s, scimId, p);
      expect(calls(s.r.fake, 'lookup')).toBe(lookups);
      expect(await liveSessions(p.id)).toEqual([...live, link].sort());
      expect(await mirror(scimId)).toMatchObject({ revoke_pending: 1 });
    });

    it(`the sweep looks nothing up and leaves the row pending (${name})`, async () => {
      const s = await scimRig();
      const { p, live, link, scimId } = await pushed(s);
      ownerOff(s, p);
      refuse(s);
      await off(s, scimId, p);
      s.r.f.clock.advance(11 * 60_000);
      const lookups = calls(s.r.fake, 'lookup');
      await drainIdp(s.r.ctx);
      expect(calls(s.r.fake, 'lookup')).toBe(lookups);
      expect(await liveSessions(p.id)).toEqual([...live, link].sort());
      expect(await mirror(scimId)).toMatchObject({ revoke_pending: 1 });
    });

    it(`membersRemoved queues and looks up nobody (${name})`, async () => {
      const s = await scimRig();
      const a = await quietPerson(s.r);
      const user = (await scim(s, 'POST', '/Users', { externalId: a.subject })).body.id;
      const made = await scim(s, 'POST', '/Groups', {
        externalId: 'grp-1',
        members: [{ value: user }],
      });
      refuse(s);
      const lookups = calls(s.r.fake, 'lookup');
      await scim(s, 'PUT', `/Groups/${made.body.id}`, { externalId: 'grp-1', members: [] });
      expect(calls(s.r.fake, 'lookup')).toBe(lookups);
      expect(await dirtyRow(a.subject)).toBeNull();
    });
  }

  it('sweepRevocations on a held gate with nothing owed makes no call', async () => {
    const s = await scimRig();
    await sweepRevocations(s.r.ctx, 'held');
    expect(calls(s.r.fake, 'lookup')).toBe(0);
  });
});

describe('SCIM effects: a frozen drain', () => {
  it('sweeps the pending row but leaves claims and due marks alone', async () => {
    const s = await scimRig();
    const org = await standardOrg(s.r.f);
    const { p, link, scimId } = await pushed(s);
    ownerOff(s, p);
    const real = s.r.fake.lookup;
    s.r.fake.lookup = async () => {
      throw new Error('IDP_UPSTREAM: down');
    };
    await off(s, scimId, p);
    s.r.fake.lookup = real;
    const invitation = await orgInvitation(s.r.f, org.id, 'invitee@example.test');
    await claim(s.r.f, { org: invitation }, p.subject, s.r.f.clock.now() + 3000);
    await markDirty(env.DB, p.subject);
    s.r.fake.frozen = true;
    s.r.f.clock.advance(11 * 60_000);
    await drainIdp(s.r.ctx);
    expect(await mirror(scimId)).toMatchObject({ revoke_pending: 0 });
    expect(await liveSessions(p.id)).toEqual([link]);
    const claims = await all<{ swept_at: number | null }>(
      env.DB,
      'SELECT swept_at FROM idp_invite_claims WHERE subject = ?',
      [p.subject],
    );
    expect(claims.map((c) => c.swept_at)).toEqual([null]);
    expect(await dirtyRow(p.subject)).not.toBeNull();
    expect(s.r.fake.writes).toBe(0);
  });
});
