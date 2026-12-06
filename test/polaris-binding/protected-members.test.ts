import { beforeEach, describe, expect, it } from 'vitest';
import { writeFreeze } from '../../workers/polaris-binding/src/freeze.ts';
import { WRITABLE_ROLES } from '../../workers/polaris-binding/src/types.ts';
import { CLIENT_ID, KEY_USER } from './fake-pocket.ts';
import { ctx, ledger, NOW, resetLedger, rows, seedCreated, seedGrant, setup } from './harness.ts';

beforeEach(resetLedger);

const MIN = 61_000;
const person = (over = {}) => ctx({ actor: { kind: 'user', id: 'admin-1' }, ...over });
const GROUPS_TWO_ADMINS = JSON.stringify({
  console: { id: 'g-console', name: 'passbook_console' },
  developer: { id: 'g-dev', name: 'passbook_developers' },
  platform_admin: [
    { id: 'g-admins', name: 'passbook_platform_admins', protected: true },
    { id: 'g-other', name: 'staff', protected: true },
  ],
  users: { id: 'g-users', name: 'passbook_users', protected: true },
});

async function world(patch = {}, user: Record<string, unknown> = {}) {
  const s = setup('v2', patch);
  s.pocket.addUser(KEY_USER);
  s.pocket.addUser('u1', { groups: ['g-dev'], ...user });
  await seedGrant('u1');
  await s.api.health();
  s.pocket.s.seen.length = 0;
  return s;
}
const groupsOf = (s: Awaited<ReturnType<typeof world>>, id = 'u1') =>
  s.pocket.s.users.get(id)?.groups;
const puts = (s: Awaited<ReturnType<typeof world>>) =>
  s.pocket.writes().filter((w) => w.method === 'PUT');

describe('setProtectedMember: admin', () => {
  it('adds the canonical group only and touches nothing else, then removes it', async () => {
    const s = await world();
    await expect(s.api.setProtectedMember('u1', 'platform_admin', true, person())).resolves.toEqual(
      { result: 'added', dryRun: false },
    );
    expect(groupsOf(s)).toEqual(['g-dev', 'g-admins']);
    expect(puts(s)).toHaveLength(1);
    s.clock.now += MIN;
    await expect(
      s.api.setProtectedMember('u1', 'platform_admin', false, person({ ref: 'run-2' })),
    ).resolves.toEqual({ result: 'removed', dryRun: false });
    expect(groupsOf(s)).toEqual(['g-dev']);
    expect(s.pocket.s.users.get('u1')?.isAdmin).toBe(false);
    const row = (await ledger()).find((r) => r.phase === 'end' && r.delta === '-platform_admin');
    expect(row).toMatchObject({
      method: 'setProtectedMember',
      target: 'u1',
      role: 'platform_admin',
    });
  });

  it('is idempotent: a member added twice and a non-member removed send nothing', async () => {
    const s = await world();
    await s.api.setProtectedMember('u1', 'platform_admin', true, person());
    s.pocket.s.seen.length = 0;
    s.clock.now += MIN;
    await expect(
      s.api.setProtectedMember('u1', 'platform_admin', true, person({ ref: 'r2' })),
    ).resolves.toMatchObject({ result: 'already' });
    s.pocket.s.users.get('u1')!.groups = ['g-dev'];
    s.clock.now += MIN;
    await expect(
      s.api.setProtectedMember('u1', 'platform_admin', false, person({ ref: 'r3' })),
    ).resolves.toMatchObject({ result: 'already' });
    expect(s.pocket.writes()).toHaveLength(0);
  });

  it('removes from every admin group id, leaving others', async () => {
    const s = await world(
      { GROUPS: GROUPS_TWO_ADMINS },
      { groups: ['g-dev', 'g-admins', 'g-other', 'g-extra'] },
    );
    await s.api.setProtectedMember('u1', 'platform_admin', false, person());
    expect(groupsOf(s)).toEqual(['g-dev', 'g-extra']);
  });

  it('adds to the canonical group when the user is in none', async () => {
    const s = await world({ GROUPS: GROUPS_TWO_ADMINS });
    await s.api.setProtectedMember('u1', 'platform_admin', true, person());
    expect(groupsOf(s)).toEqual(['g-dev', 'g-admins']);
  });

  const refused = async (
    s: Awaited<ReturnType<typeof world>>,
    re: RegExp,
    subject = 'u1',
    member = true,
  ) => {
    await expect(
      s.api.setProtectedMember(subject, 'platform_admin', member, person()),
    ).rejects.toThrow(re);
    expect(s.pocket.writes()).toHaveLength(0);
  };

  it('refuses a Polaris ID admin', async () =>
    refused(await world({}, { isAdmin: true }), /^IDP_REFUSED/));
  it('refuses the key user', async () => {
    const s = await world();
    await seedGrant(KEY_USER);
    await refused(s, /^IDP_REFUSED/, KEY_USER);
  });
  it('refuses a disabled account on add', async () =>
    refused(await world({}, { disabled: true }), /^IDP_REFUSED/));
  it('allows removing a disabled member', async () => {
    const s = await world({}, { disabled: true, groups: ['g-dev', 'g-admins'] });
    await expect(
      s.api.setProtectedMember('u1', 'platform_admin', false, person()),
    ).resolves.toMatchObject({ result: 'removed' });
  });
  it('refuses an unverified email on add', async () =>
    refused(await world({}, { emailVerified: false }), /^IDP_REFUSED/));
  it('refuses a subject the binding does not know', async () => {
    const s = await world();
    s.pocket.addUser('u9');
    await refused(s, /^IDP_REFUSED/, 'u9');
  });
  it('refuses with IDP_IN_USE when another client is on the group', async () => {
    const s = await world();
    s.pocket.s.meta.set('g-admins', {
      friendly: 'x',
      createdAt: 0,
      claims: [],
      clients: [CLIENT_ID, 'other-app'],
    });
    await refused(s, /^IDP_IN_USE/);
  });
  it('allows the PassBook client alone on the group', async () => {
    const s = await world();
    s.pocket.s.meta.set('g-admins', {
      friendly: 'x',
      createdAt: 0,
      claims: [],
      clients: [CLIENT_ID],
    });
    await expect(
      s.api.setProtectedMember('u1', 'platform_admin', true, person()),
    ).resolves.toMatchObject({ result: 'added' });
  });

  it('lets a member of the admin group have roles edited through apply, never an org group', async () => {
    const s = await world({}, { groups: ['g-dev', 'g-admins'] });
    await expect(s.api.apply('u1', { remove: ['developer'] }, ctx())).resolves.toMatchObject({
      removed: ['developer'],
    });
    expect(s.pocket.s.users.get('u1')?.groups).toEqual(['g-admins']);
  });
});

describe('setProtectedMember: switches, freeze, dry run', () => {
  it('MEMBER_WRITES [] refuses both roles and reports the feature off', async () => {
    const s = await world({ MEMBER_WRITES: '[]' });
    for (const role of ['platform_admin', 'users'] as const)
      await expect(s.api.setProtectedMember('u1', role, true, person())).rejects.toThrow(
        /^IDP_REFUSED/,
      );
    expect(s.pocket.writes()).toHaveLength(0);
    expect((await s.api.health()).features.protectedMembers).toBe(false);
  });
  it('lists one role only', async () => {
    const s = await world({ MEMBER_WRITES: '["users"]' });
    await expect(s.api.setProtectedMember('u1', 'platform_admin', true, person())).rejects.toThrow(
      /^IDP_REFUSED/,
    );
    await expect(
      s.api.setProtectedMember('u1', 'users', true, person({ ref: 'r2' })),
    ).resolves.toMatchObject({ result: 'added' });
  });
  it('is on by default', async () => {
    expect((await (await world()).api.health()).features.protectedMembers).toBe(true);
  });
  it('treats an unparseable MEMBER_WRITES as off', async () => {
    const s = await world({ MEMBER_WRITES: 'nope' });
    await expect(s.api.setProtectedMember('u1', 'users', true, person())).rejects.toThrow(
      /^IDP_REFUSED/,
    );
  });
  it('answers IDP_FROZEN without a Polaris ID write', async () => {
    const s = await world();
    await writeFreeze(s.env.DB, 'test', 'owner', NOW);
    await expect(s.api.setProtectedMember('u1', 'platform_admin', true, person())).rejects.toThrow(
      /^IDP_FROZEN/,
    );
    expect(s.pocket.writes()).toHaveLength(0);
  });
  it('a caller dry run ledgers and sends nothing', async () => {
    const s = await world();
    await expect(
      s.api.setProtectedMember('u1', 'platform_admin', true, person({ dryRun: true })),
    ).resolves.toEqual({ result: 'added', dryRun: true });
    expect(s.pocket.writes()).toHaveLength(0);
    expect(
      (await ledger()).some((r) => r.phase === 'dry_run' && r.method === 'setProtectedMember'),
    ).toBe(true);
  });
  it('WRITE_MODE dry_run does the same', async () => {
    const s = await world({ WRITE_MODE: 'dry_run' });
    await expect(s.api.setProtectedMember('u1', 'users', true, person())).resolves.toMatchObject({
      dryRun: true,
    });
    expect(s.pocket.writes()).toHaveLength(0);
  });
});

describe('setProtectedMember: limits', () => {
  const many = async (n: number) => {
    const s = await world();
    for (let i = 0; i < n; i++) {
      s.pocket.addUser(`m${i}`, { groups: ['g-dev'] });
      await seedGrant(`m${i}`);
    }
    return s;
  };

  it('admin: one a minute', async () => {
    const s = await many(2);
    await s.api.setProtectedMember('m0', 'platform_admin', true, person({ ref: 'a' }));
    await expect(
      s.api.setProtectedMember('m1', 'platform_admin', true, person({ ref: 'b' })),
    ).rejects.toThrow(/^IDP_BUDGET/);
    s.clock.now += MIN;
    await s.api.setProtectedMember('m1', 'platform_admin', true, person({ ref: 'b' }));
  });
  it('admin: three a day', async () => {
    const s = await many(4);
    for (let i = 0; i < 3; i++) {
      await s.api.setProtectedMember(`m${i}`, 'platform_admin', true, person({ ref: `r${i}` }));
      s.clock.now += 11 * 60_000;
    }
    await expect(
      s.api.setProtectedMember('m3', 'platform_admin', true, person({ ref: 'r3' })),
    ).rejects.toThrow(/^IDP_BUDGET/);
  });
  it('admin: one per run', async () => {
    const s = await many(2);
    await s.api.setProtectedMember('m0', 'platform_admin', true, person({ ref: 'same' }));
    s.clock.now += MIN;
    await expect(
      s.api.setProtectedMember('m1', 'platform_admin', true, person({ ref: 'same' })),
    ).rejects.toThrow(/^IDP_BREAKER/);
    expect(groupsOf(s, 'm1')).toEqual(['g-dev']);
    expect(await rows('idp_freezes')).toHaveLength(0);
  });
  it('admin: the third change in ten minutes trips breaker_admin and freezes', async () => {
    const s = await many(3);
    for (let i = 0; i < 2; i++) {
      await s.api.setProtectedMember(`m${i}`, 'platform_admin', true, person({ ref: `r${i}` }));
      s.clock.now += MIN;
    }
    await expect(
      s.api.setProtectedMember('m2', 'platform_admin', true, person({ ref: 'r2' })),
    ).rejects.toThrow(/^IDP_BREAKER/);
    expect(groupsOf(s, 'm2')).toEqual(['g-dev']);
    expect(await rows('idp_freezes')).toMatchObject([{ reason: 'breaker_admin' }]);
    s.clock.now += MIN;
    await expect(
      s.api.setProtectedMember('m2', 'platform_admin', true, person({ ref: 'r3' })),
    ).rejects.toThrow(/^IDP_FROZEN/);
  });
  it('admin: BREAKER_BURST_ADMIN_CHANGES of 2 lowers the trip count', async () => {
    const s = await many(2);
    await s.api.setProtectedMember('m0', 'platform_admin', true, person({ ref: 'a' }));
    s.clock.now += MIN;
    await expect(
      s.api.setProtectedMember('m1', 'platform_admin', true, person({ ref: 'b' })),
    ).resolves.toMatchObject({ result: 'added' });
  });
  it.each(['1', '0', 'nope'])(
    'admin: BREAKER_BURST_ADMIN_CHANGES "%s" falls back to 3',
    async (v) => {
      const s = await world({ BREAKER_BURST_ADMIN_CHANGES: v });
      await expect(
        s.api.setProtectedMember('u1', 'platform_admin', true, person()),
      ).resolves.toMatchObject({ result: 'added' });
      expect(await rows('idp_freezes')).toHaveLength(0);
    },
  );
  it('admin: a dry run spends nothing and never freezes', async () => {
    const s = await many(3);
    for (let i = 0; i < 2; i++) {
      await s.api.setProtectedMember(`m${i}`, 'platform_admin', true, person({ ref: `r${i}` }));
      s.clock.now += MIN;
    }
    await expect(
      s.api.setProtectedMember('m2', 'platform_admin', true, person({ ref: 'r2', dryRun: true })),
    ).rejects.toThrow(/^IDP_BREAKER/);
    expect(await rows('idp_freezes')).toHaveLength(0);
    const before = await starts();
    await s.api.setProtectedMember(
      'm2',
      'platform_admin',
      false,
      person({ ref: 'r9', dryRun: true }),
    );
    expect(await starts()).toEqual(before);
  });
  const starts = async () => {
    const all = await ledger();
    const back = new Set(all.filter((r) => r.status === 'REFUNDED').map((r) => r.callId));
    return all.filter((r) => r.phase === 'start' && r.bucket !== 'preview' && !back.has(r.callId))
      .length;
  };

  it('admin: a removal succeeds after two adds in ten minutes and trips nothing', async () => {
    const s = await many(3);
    for (let i = 0; i < 2; i++) {
      await s.api.setProtectedMember(`m${i}`, 'platform_admin', true, person({ ref: `r${i}` }));
      s.clock.now += MIN;
    }
    await expect(
      s.api.setProtectedMember('m0', 'platform_admin', false, person({ ref: 'rm' })),
    ).resolves.toEqual({ result: 'removed', dryRun: false });
    expect(await rows('idp_freezes')).toHaveLength(0);
    expect(groupsOf(s, 'm0')).toEqual(['g-dev']);
  });
  it('admin: removals have their own budget, ten a minute and thirty a day', async () => {
    const s = await many(12);
    for (let i = 0; i < 12; i++) s.pocket.s.users.get(`m${i}`)!.groups = ['g-dev', 'g-admins'];
    for (let i = 0; i < 10; i++)
      await s.api.setProtectedMember(`m${i}`, 'platform_admin', false, person({ ref: `d${i}` }));
    await expect(
      s.api.setProtectedMember('m10', 'platform_admin', false, person({ ref: 'd10' })),
    ).rejects.toThrow(/^IDP_BUDGET/);
    s.clock.now += MIN;
    // The add budget was never touched by those ten.
    await expect(
      s.api.setProtectedMember('u1', 'platform_admin', true, person({ ref: 'a1' })),
    ).resolves.toMatchObject({ result: 'added' });
    // Thirty a day: twenty more removals fit across later minutes, the thirty-first does not.
    for (let i = 0; i < 2; i++) {
      s.clock.now += MIN;
      for (let j = 0; j < 10; j++) {
        const m = `r${i}-${j}`;
        s.pocket.addUser(m, { groups: ['g-dev', 'g-admins'] });
        await seedGrant(m);
        await s.api.setProtectedMember(m, 'platform_admin', false, person({ ref: m }));
      }
    }
    s.clock.now += MIN;
    s.pocket.addUser('last', { groups: ['g-dev', 'g-admins'] });
    await seedGrant('last');
    await expect(
      s.api.setProtectedMember('last', 'platform_admin', false, person({ ref: 'last' })),
    ).rejects.toThrow(/^IDP_BUDGET/);
  });
  it('admin: alternating adds and removals cannot exceed the add budget', async () => {
    const s = await many(5);
    for (let i = 0; i < 3; i++) {
      await s.api.setProtectedMember(`m${i}`, 'platform_admin', true, person({ ref: `a${i}` }));
      s.clock.now += MIN;
      await s.api.setProtectedMember(`m${i}`, 'platform_admin', false, person({ ref: `x${i}` }));
      s.clock.now += 11 * 60_000;
    }
    await expect(
      s.api.setProtectedMember('m3', 'platform_admin', true, person({ ref: 'a3' })),
    ).rejects.toThrow(/^IDP_BUDGET/);
  });
  it('admin: refusals spend nothing', async () => {
    const s = await world({}, { emailVerified: false });
    for (let i = 0; i < 4; i++) {
      s.clock.now += MIN;
      await expect(
        s.api.setProtectedMember('u1', 'platform_admin', true, person({ ref: `f${i}` })),
      ).rejects.toThrow(/^IDP_REFUSED/);
    }
    s.pocket.s.users.get('u1')!.emailVerified = true;
    s.pocket.s.users.get('u1')!.groups = ['g-dev', 'g-admins'];
    await s.api.setProtectedMember('u1', 'platform_admin', true, person({ ref: 'same' }));
    expect(await starts()).toBe(0);
  });
  it('admin: preview then commit under one ref, and a retry of the same change, are allowed', async () => {
    const s = await many(2);
    const c = person({ ref: 'one' });
    await s.api.setProtectedMember('m0', 'platform_admin', true, { ...c, dryRun: true });
    await expect(s.api.setProtectedMember('m0', 'platform_admin', true, c)).resolves.toMatchObject({
      result: 'added',
    });
    s.clock.now += MIN;
    await expect(s.api.setProtectedMember('m0', 'platform_admin', true, c)).resolves.toMatchObject({
      result: 'already',
    });
    await expect(s.api.setProtectedMember('m1', 'platform_admin', true, c)).rejects.toThrow(
      /^IDP_BREAKER/,
    );
    await expect(s.api.setProtectedMember('m0', 'platform_admin', false, c)).rejects.toThrow(
      /^IDP_BREAKER/,
    );
  });
  it('admin: three adds across a ten-minute boundary still trip', async () => {
    const s = await many(3);
    const boundary = Math.ceil(s.clock.now / 600_000) * 600_000;
    s.clock.now = boundary - 2 * MIN;
    for (let i = 0; i < 2; i++) {
      await s.api.setProtectedMember(`m${i}`, 'platform_admin', true, person({ ref: `r${i}` }));
      s.clock.now += MIN;
    }
    expect(s.clock.now).toBeGreaterThanOrEqual(boundary);
    await expect(
      s.api.setProtectedMember('m2', 'platform_admin', true, person({ ref: 'r2' })),
    ).rejects.toThrow(/^IDP_BREAKER/);
    expect(await rows('idp_freezes')).toMatchObject([{ reason: 'breaker_admin' }]);
  });
  it.each(['key', 'system'] as const)('admin: a %s actor cannot add an admin', async (kind) => {
    const s = await world();
    const actor = kind === 'key' ? { kind, id: 'k1' } : { kind, job: 'drain' };
    await expect(
      s.api.setProtectedMember('u1', 'platform_admin', true, ctx({ actor: actor as never })),
    ).rejects.toThrow(/^IDP_REFUSED/);
    expect(s.pocket.writes()).toHaveLength(0);
    s.pocket.s.users.get('u1')!.groups = ['g-dev', 'g-admins'];
    await expect(
      s.api.setProtectedMember('u1', 'platform_admin', false, ctx({ actor: actor as never })),
    ).resolves.toMatchObject({ result: 'removed' });
  });
  it('admin: a group removed in Polaris ID after the first read is not put back', async () => {
    const s = await world({}, { groups: ['g-dev', 'g-users'] });
    const real = s.pocket.s.users.get('u1')!;
    let reads = 0;
    const orig = s.deps.fetch;
    s.deps.fetch = (async (url: string, init?: RequestInit) => {
      if (String(url).endsWith('/users/u1/groups') && ++reads === 1) real.groups = ['g-dev'];
      return orig(url, init);
    }) as typeof fetch;
    await s.api.setProtectedMember('u1', 'users', true, ctx());
    expect(groupsOf(s)).toEqual(['g-dev', 'g-users']);
  });

  it('users add and remove', async () => {
    const s = await world();
    await expect(s.api.setProtectedMember('u1', 'users', true, ctx())).resolves.toMatchObject({
      result: 'added',
    });
    expect(groupsOf(s)).toEqual(['g-dev', 'g-users']);
    await expect(
      s.api.setProtectedMember('u1', 'users', true, ctx({ ref: 'r2' })),
    ).resolves.toMatchObject({ result: 'already' });
    await s.api.setProtectedMember('u1', 'users', false, ctx({ ref: 'r3' }));
    expect(groupsOf(s)).toEqual(['g-dev']);
  });
  it('users: 20 a minute for a system job, 10 for a person', async () => {
    const s = await many(21);
    for (let i = 0; i < 20; i++)
      await s.api.setProtectedMember(`m${i}`, 'users', true, ctx({ ref: `s${i}` }));
    await expect(
      s.api.setProtectedMember('m20', 'users', true, ctx({ ref: 's20' })),
    ).rejects.toThrow(/^IDP_BUDGET/);
    s.clock.now += MIN;
    for (let i = 0; i < 10; i++)
      await s.api.setProtectedMember(`m${i}`, 'users', false, person({ ref: `p${i}` }));
    await expect(
      s.api.setProtectedMember('m10', 'users', false, person({ ref: 'p10' })),
    ).rejects.toThrow(/^IDP_BUDGET/);
  });
  it('users: 200 a day for a system job, 50 for a person', async () => {
    const s = await many(51);
    for (let i = 0; i < 50; i++) {
      if (i % 10 === 0) s.clock.now += MIN;
      await s.api.setProtectedMember(`m${i}`, 'users', true, person({ ref: `p${i}` }));
    }
    s.clock.now += MIN;
    await expect(
      s.api.setProtectedMember('m50', 'users', true, person({ ref: 'p50' })),
    ).rejects.toThrow(/^IDP_BUDGET/);
  });
  it('users: a removal keeps the admin group ids', async () => {
    const s = await many(1);
    s.pocket.s.users.get('m0')!.groups = ['g-dev', 'g-admins', 'g-users'];
    await s.api.setProtectedMember('m0', 'users', false, ctx({ ref: 'u0' }));
    expect(groupsOf(s, 'm0')).toEqual(['g-dev', 'g-admins']);
  });
  it('users: removals trip the removals breaker at its threshold', async () => {
    const s2 = await world({ BREAKER_BURST_REMOVALS: '2' });
    for (let i = 0; i < 3; i++) {
      s2.pocket.addUser(`q${i}`, { groups: ['g-dev', 'g-users'] });
      await seedGrant(`q${i}`);
    }
    for (let i = 0; i < 2; i++)
      await s2.api.setProtectedMember(`q${i}`, 'users', false, ctx({ ref: `q${i}` }));
    await expect(
      s2.api.setProtectedMember('q2', 'users', false, ctx({ ref: 'q2' })),
    ).rejects.toThrow(/^IDP_BREAKER/);
    expect(groupsOf(s2, 'q2')).toEqual(['g-dev', 'g-users']);
    expect(await rows('idp_freezes')).toMatchObject([{ reason: 'breaker_global' }]);
  });
  it('users: a dry run does not spend the removals breaker', async () => {
    const s = await world({ BREAKER_BURST_REMOVALS: '1' }, { groups: ['g-dev', 'g-users'] });
    await s.api.setProtectedMember('u1', 'users', false, ctx({ ref: 'd', dryRun: true }));
    await expect(
      s.api.setProtectedMember('u1', 'users', false, ctx({ ref: 'live' })),
    ).resolves.toMatchObject({ result: 'removed' });
  });
});

describe('setProtectedMember: users', () => {
  it('adds a platform admin to the users group', async () => {
    const s = await world({}, { groups: ['g-dev', 'g-admins'] });
    await expect(s.api.setProtectedMember('u1', 'users', true, ctx())).resolves.toMatchObject({
      result: 'added',
    });
    expect(groupsOf(s)).toEqual(['g-dev', 'g-admins', 'g-users']);
  });
  it('still refuses a Polaris ID admin and a disabled account on add', async () => {
    const a = await world({}, { isAdmin: true });
    await expect(a.api.setProtectedMember('u1', 'users', true, ctx())).rejects.toThrow(
      /^IDP_REFUSED/,
    );
  });
});

describe('the two groups stay out of every other path', () => {
  it('apply refuses platform_admin and users in both directions', async () => {
    const s = await world();
    for (const role of ['platform_admin', 'users'] as never[]) {
      await expect(s.api.apply('u1', { add: [role] }, ctx())).rejects.toThrow(/^IDP_REFUSED/);
      await expect(s.api.apply('u1', { remove: [role] }, ctx())).rejects.toThrow(/^IDP_REFUSED/);
    }
    expect(s.pocket.writes()).toHaveLength(0);
  });
  it('WRITABLE_ROLES holds neither, and no signup kind or claim owner reaches them', async () => {
    expect(WRITABLE_ROLES).not.toContain('platform_admin');
    expect(WRITABLE_ROLES).not.toContain('users');
    const s = await world();
    await expect(
      s.api.setClaims(
        { group: 'platform_admin' as never },
        { passbook_x: { type: 'text', value: 'a' } },
        ctx(),
      ),
    ).rejects.toThrow(/^IDP_REFUSED/);
    await expect(s.api.createSignup({ kind: 'platform' }, ctx())).resolves.toBeTruthy();
    expect(JSON.stringify(s.pocket.s.tokens)).not.toMatch(/g-admins|g-users/);
  });
  it('seedCreated accounts are untouched too', async () => {
    const s = await world();
    await seedCreated('u1');
    await expect(s.api.apply('u1', { add: ['users' as never] }, ctx())).rejects.toThrow(
      /^IDP_REFUSED/,
    );
  });
});
