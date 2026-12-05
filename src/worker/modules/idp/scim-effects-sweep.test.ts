import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { first } from '../../platform/db.ts';
import type { Person } from './access-test-fixtures.ts';
import { drainIdp } from './jobs.ts';
import { mirror, off, ownerOff, pushed } from './scim-effects-test-fixtures.ts';
import { scimRig } from './scim-test-fixtures.ts';
import { liveSessions } from './sync-test-fixtures.ts';

afterEach(() => vi.restoreAllMocks());

describe('SCIM effects: the sweep does not stall on a row it cannot settle', () => {
  it('backs a failing row off, so newer rows are settled, and tries it again later', async () => {
    const s = await scimRig();
    const failing = new Set<string>();
    const lookup = s.r.fake.lookup.bind(s.r.fake);
    s.r.fake.lookup = async (subject) => {
      if (failing.has(subject)) throw new Error('IDP_UPSTREAM: down');
      return lookup(subject);
    };
    const stuck: Person[] = [];
    for (let i = 0; i < 20; i++) {
      const a = await pushed(s);
      failing.add(a.p.subject);
      ownerOff(s, a.p);
      await off(s, a.scimId, a.p);
      stuck.push(a.p);
    }
    s.r.f.clock.advance(1_000);
    const newer = await pushed(s);
    ownerOff(s, newer.p);
    s.r.fake.lookup = async () => {
      throw new Error('IDP_UPSTREAM: down');
    };
    await off(s, newer.scimId, newer.p);
    s.r.fake.lookup = async (subject) => {
      if (failing.has(subject)) throw new Error('IDP_UPSTREAM: down');
      return lookup(subject);
    };
    await drainIdp(s.r.ctx);
    expect(await mirror(newer.scimId), 'first batch is the 20 older rows').toMatchObject({
      revoke_pending: 1,
    });
    const row = await first<{ revoke_tries: number; revoke_next_at: number }>(
      env.DB,
      'SELECT revoke_tries, revoke_next_at FROM idp_directory_users WHERE subject = ?',
      [stuck[0]?.subject ?? ''],
    );
    expect(row?.revoke_tries).toBe(1);
    expect(row?.revoke_next_at).toBeGreaterThan(s.r.f.clock.now());
    await drainIdp(s.r.ctx);
    expect(await mirror(newer.scimId)).toMatchObject({ revoke_pending: 0 });
    expect(await liveSessions(newer.p.id)).toEqual([newer.link]);
    // Past the backoff the failing rows are tried again, and settle once Polaris ID answers.
    failing.clear();
    s.r.f.clock.advance(11 * 60_000);
    await drainIdp(s.r.ctx);
    // The due rows are taken in id order, which is random here, and a drain ends only so many
    // people: which stuck rows settle first is not fixed, so the check is that some did.
    const live = await Promise.all(stuck.map((p) => liveSessions(p.id)));
    expect(live.filter((l) => l.length === 1).length).toBeGreaterThan(0);
  });
});
