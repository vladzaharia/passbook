import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { parseRenames } from '../../workers/polaris-binding/src/registry-renames.ts';
import {
  recordRoleGroup,
  setGroupLive,
  takeIntent,
} from '../../workers/polaris-binding/src/store-groups.ts';
import { ledger, resetLedger, rows } from './harness.ts';
import { setupCimd, setupCtx, writes } from './setup-harness.ts';

beforeEach(resetLedger);
const run = (r = 'r1', over = {}) => setupCtx({ ref: r, ...over });
const CLIENT = 'https://passbook.mobile/auth/oidc/client-metadata.json';

const RENAMES = {
  wallet_admins: 'passbook_platform_admins',
  wallet_users: 'passbook_users',
  wallet_org_admins: 'passbook_console',
};
const NONE = Symbol('none');
const groups = (renames: unknown = RENAMES) =>
  JSON.stringify({
    aliases: ['wallet_org_admins'],
    console: { name: 'passbook_console' },
    developer: { name: 'passbook_developers' },
    platform_admin: [
      { name: 'wallet_admins', protected: true },
      { name: 'passbook_platform_admins', protected: true },
    ],
    users: [
      { name: 'wallet_users', protected: true },
      { name: 'passbook_users', friendlyName: 'PassBook users', protected: true },
    ],
    ...(renames === NONE ? {} : { renames }),
  });

/** A legacy instance: the admin, users and console groups still carry their wallet_* names. */
function legacy(patch: { renames?: unknown } = {}) {
  const h = setupCimd('v2', {
    patch: { GROUPS: groups('renames' in patch ? patch.renames : RENAMES) },
  });
  const n = h.pocket.s.groupNames;
  n['g-admins'] = 'wallet_admins';
  n['g-users'] = 'wallet_users';
  n['g-console'] = 'wallet_org_admins';
  return h;
}
const puts = (h: ReturnType<typeof legacy>) =>
  h.pocket.s.seen.filter((r) => r.method === 'PUT' && /\/user-groups\/[^/]+$/.test(r.path));
const status = async (h: ReturnType<typeof legacy>) => (await h.api.setupStatus()).groupPlan;
const live = (h: ReturnType<typeof legacy>, id: string) => h.pocket.s.groupNames[id] ?? 'renamed';

describe('registry-renames', () => {
  const env0 = (renames: unknown) => ({ GROUPS: groups(renames), GROUP_PREFIX: 'passbook_' });
  it('parses the deployed map, each entry with its role', () => {
    expect(parseRenames(env0(RENAMES))).toEqual([
      { role: 'platform_admin', from: 'wallet_admins', to: 'passbook_platform_admins' },
      { role: 'users', from: 'wallet_users', to: 'passbook_users' },
      { role: 'console', from: 'wallet_org_admins', to: 'passbook_console' },
    ]);
    expect(parseRenames({ GROUPS: groups(NONE), GROUP_PREFIX: 'passbook_' })).toEqual([]);
  });
  it('accepts an alias only for the console role', () => {
    expect(parseRenames(env0({ wallet_org_admins: 'passbook_console' }))).toEqual([
      { role: 'console', from: 'wallet_org_admins', to: 'passbook_console' },
    ]);
  });
  it.each([
    ['an unknown from', { nope: 'passbook_users' }],
    ['a to without the prefix', { wallet_users: 'wallet_members' }],
    ['a to that is not configured', { wallet_users: 'passbook_nothing' }],
    ['a to of another role', { wallet_users: 'passbook_console' }],
    ['a from of another role', { wallet_admins: 'passbook_users' }],
    ['an alias to the platform admin name', { wallet_org_admins: 'passbook_platform_admins' }],
    ['an alias to the users name', { wallet_org_admins: 'passbook_users' }],
    ['a non-string to', { wallet_users: 7 }],
    ['an array', ['wallet_users']],
    [
      'two renames for one role',
      { wallet_users: 'passbook_users', wallet_admins: 'passbook_users' },
    ],
  ])('rejects %s', (_n, renames) => {
    expect(parseRenames(env0(renames))).toBeNull();
  });
  it('is a misconfiguration the setup gate reports', async () => {
    const h = setupCimd('v2', { patch: { GROUPS: groups({ nope: 'passbook_users' }) } });
    await expect(h.api.placeRoleGroups(run())).rejects.toMatchObject({
      code: 'IDP_UNSAFE_CONFIG',
    });
    expect((await h.api.health()).setupBlock).toContain('env_renames');
    expect(writes(h)).toEqual([]);
  });
});

describe('groupPlan', () => {
  it('names every role and what setup does, for a legacy instance', async () => {
    const h = legacy();
    expect(await status(h)).toEqual([
      { role: 'console', name: 'passbook_console', action: 'rename', from: 'wallet_org_admins' },
      { role: 'developer', name: 'passbook_developers', action: 'use' },
      {
        role: 'platform_admin',
        name: 'passbook_platform_admins',
        action: 'rename',
        from: 'wallet_admins',
      },
      { role: 'users', name: 'passbook_users', action: 'rename', from: 'wallet_users' },
    ]);
    // The role map is what an Apply without the flag does: the console group is created, nothing is renamed.
    expect((await h.api.setupStatus()).roles).toEqual({
      console: 'create',
      developer: 'adopt',
      platform_admin: 'missing',
      users: 'missing',
    });
  });

  it('reports a mixed instance: use, create, keep, done', async () => {
    const h = legacy();
    h.pocket.s.groupNames['g-users'] = 'passbook_users';
    h.pocket.s.missing.add('g-console');
    h.pocket.s.missing.add('g-dev');
    h.pocket.s.groupNames['g-support'] = 'passbook_platform_admins';
    expect(await status(h)).toEqual([
      { role: 'console', name: 'passbook_console', action: 'create' },
      { role: 'developer', name: 'passbook_developers', action: 'create' },
      {
        role: 'platform_admin',
        name: 'passbook_platform_admins',
        action: 'keep',
        from: 'wallet_admins',
      },
      { role: 'users', name: 'passbook_users', action: 'use' },
    ]);
  });

  it('reports a recorded new name as done', async () => {
    const h = legacy();
    await h.api.placeRoleGroups(run('p', { rename: true }));
    expect(await status(h)).toEqual([
      { role: 'console', name: 'passbook_console', action: 'done' },
      { role: 'developer', name: 'passbook_developers', action: 'done' },
      { role: 'platform_admin', name: 'passbook_platform_admins', action: 'done' },
      { role: 'users', name: 'passbook_users', action: 'done' },
    ]);
  });

  it('reports a missing admin group as missing', async () => {
    const m = setupCimd('v2', { names: true });
    m.pocket.s.missing.add('g-admins');
    expect((await status(m))?.find((r) => r.role === 'platform_admin')).toMatchObject({
      action: 'missing',
    });
  });
});

describe('placeRoleGroups with rename', () => {
  it('renames in place, name only, then records under the new name', async () => {
    const h = legacy();
    const res = await h.api.placeRoleGroups(run('a1', { rename: true }));
    expect(res).toEqual({
      roles: {
        console: 'adopted',
        developer: 'adopted',
        platform_admin: 'recorded',
        users: 'recorded',
      },
      dryRun: false,
    });
    expect(puts(h).map((p) => p.path.split('/').pop())).toEqual([
      'g-admins',
      'g-users',
      'g-console',
    ]);
    // Threat: the body carries the new name and the friendly name as read, nothing else; no member route.
    for (const p of puts(h))
      expect(Object.keys(p.body as object).sort()).toEqual(['friendlyName', 'name']);
    expect(puts(h).map((p) => (p.body as { name: string }).name)).toEqual([
      'passbook_platform_admins',
      'passbook_users',
      'passbook_console',
    ]);
    expect(
      h.pocket.s.seen
        .filter((r) => r.method !== 'GET')
        .every((r) => /\/user-groups\/[^/]+$/.test(r.path)),
    ).toBe(true);
    const rec = await rows('idp_groups');
    expect(rec.find((g) => g.key === 'platform_admin:passbook_platform_admins')).toMatchObject({
      group_id: 'g-admins',
      name: 'passbook_platform_admins',
      state: 'live',
      created_by_binding: 0,
    });
    expect(rec.find((g) => g.key === 'users:passbook_users')).toMatchObject({
      group_id: 'g-users',
    });
    expect(rec.find((g) => g.key === 'console')).toMatchObject({
      group_id: 'g-console',
      name: 'passbook_console',
    });
    expect(rec.some((g) => String(g.name).startsWith('wallet_'))).toBe(false);
    expect(live(h, 'g-admins')).toBe('renamed');
    expect((await h.api.health()).unsafe).toEqual([]);
    // #803: the live rename ledgers the old and the new name.
    expect(
      (await ledger()).some(
        (r) =>
          r.phase === 'end' &&
          r.delta === 'rename wallet_admins->passbook_platform_admins' &&
          r.target === 'platform_admin',
      ),
    ).toBe(true);
  });

  it('a second Apply is a no-op', async () => {
    const h = legacy();
    await h.api.placeRoleGroups(run('a1', { rename: true }));
    h.clock.now += 61_000;
    const before = h.pocket.s.seen.length;
    const again = await h.api.placeRoleGroups(run('a2', { rename: true }));
    expect(Object.values(again.roles).every((v) => v === 'already')).toBe(true);
    expect(h.pocket.s.seen.slice(before).every((r) => r.method === 'GET')).toBe(true);
  });

  it('a dry run sends no PUT, records nothing and ledgers from to to', async () => {
    const h = legacy();
    const res = await h.api.placeRoleGroups({ ...run('d1', { rename: true }), dryRun: true });
    expect(res.dryRun).toBe(true);
    expect(res.roles).toMatchObject({ platform_admin: 'recorded', users: 'recorded' });
    expect(writes(h)).toEqual([]);
    expect(await rows('idp_groups')).toEqual([]);
    const l = await ledger();
    expect(
      l.some(
        (r) =>
          r.phase === 'dry_run' && r.delta === 'rename wallet_admins->passbook_platform_admins',
      ),
    ).toBe(true);
  });

  it('without the flag nothing is renamed, recorded or created for a protected role; the others are placed', async () => {
    const h = legacy();
    const res = await h.api.placeRoleGroups(run('n1'));
    expect(res.roles).toMatchObject({ platform_admin: 'missing', users: 'missing' });
    expect(res.roles.developer).toBe('adopted');
    expect(puts(h)).toEqual([]);
    const keys = (await rows('idp_groups')).map((g) => g.key);
    expect(keys).toEqual(expect.arrayContaining(['console', 'developer']));
    expect(
      keys.filter((k) => String(k).startsWith('platform_admin') || String(k).startsWith('users')),
    ).toEqual([]);
    expect((await status(h))?.filter((r) => r.action === 'rename').map((r) => r.role)).toEqual([
      'platform_admin',
      'users',
    ]);
  });

  it('a flagged Apply after a block is cleared renames and records the new name', async () => {
    const h = legacy();
    h.pocket.s.ldap.add('g-admins');
    await h.api.placeRoleGroups(run('bl', { rename: true }));
    expect((await rows('idp_groups')).map((g) => g.key)).not.toContain(
      'platform_admin:wallet_admins',
    );
    h.pocket.s.ldap.delete('g-admins');
    h.clock.now += 61_000;
    await h.api.placeRoleGroups(run('bl2', { rename: true }));
    const found = (await rows('idp_groups')).filter((g) => g.group_id === 'g-admins');
    expect(found.map((g) => g.key)).toEqual(['platform_admin:passbook_platform_admins']);
  });

  it('a taken-up users intent is not reused for a renamed group: conflict before any PUT', async () => {
    const h = legacy();
    await env.DB.prepare(
      "INSERT INTO idp_groups (key, kind, state, name, friendly_name, created_by_binding, ref, created_at) VALUES ('users:passbook_users', 'role', 'abandoned', 'passbook_users', 'PassBook users', 1, 'old', 1)",
    ).run();
    await expect(h.api.placeRoleGroups(run('ri', { rename: true }))).rejects.toMatchObject({
      code: 'IDP_CONFLICT',
    });
    expect(puts(h).some((p) => p.path.endsWith('/g-users'))).toBe(false);
  });

  it('an abandoned custom group row cannot be revived', async () => {
    await env.DB.prepare(
      "INSERT INTO idp_groups (key, kind, state, name, friendly_name, created_by_binding, ref, created_at) VALUES ('g:x', 'custom', 'abandoned', 'passbook_x', 'X', 1, 'old', 1)",
    ).run();
    await expect(
      env.DB.prepare("UPDATE idp_groups SET state = 'pending' WHERE key = 'g:x'").run(),
    ).rejects.toThrow();
    await expect(
      takeIntent(env.DB, { key: 'g:x', name: 'passbook_x', friendly: 'X', ref: 'r' }),
    ).rejects.toMatchObject({ code: 'IDP_CONFLICT' });
  });

  it('setGroupLive on a row that is not pending fails loudly', async () => {
    await expect(setGroupLive(env.DB, 'nope', 'g1')).rejects.toMatchObject({
      code: 'IDP_CONFLICT',
    });
  });

  it('a non-boolean flag is no flag', async () => {
    const h2 = legacy();
    await h2.api.placeRoleGroups(run('n2', { rename: 'true' }));
    expect(puts(h2)).toEqual([]);
  });

  it('with no renames configured the flag does nothing', async () => {
    const h = legacy({ renames: NONE });
    await h.api.placeRoleGroups(run('n3', { rename: true }));
    expect(puts(h)).toEqual([]);
  });

  it('heals after a crash that followed the PUT: the next plan uses the new name', async () => {
    const h = legacy();
    h.pocket.s.groupNames['g-admins'] = 'passbook_platform_admins';
    expect((await status(h))?.find((r) => r.role === 'platform_admin')).toMatchObject({
      action: 'use',
    });
    await h.api.placeRoleGroups(run('h1', { rename: true }));
    expect(
      (await rows('idp_groups')).find((g) => g.key === 'platform_admin:passbook_platform_admins'),
    ).toMatchObject({ group_id: 'g-admins' });
    expect(puts(h).some((p) => p.path.endsWith('/g-admins'))).toBe(false);
  });

  it('keeps both groups when both names exist', async () => {
    const h = legacy();
    h.pocket.s.groupNames['g-support'] = 'passbook_platform_admins';
    await h.api.placeRoleGroups(run('k1', { rename: true }));
    expect(puts(h).some((p) => p.path.endsWith('/g-admins'))).toBe(false);
    const keys = (await rows('idp_groups')).map((g) => g.key);
    expect(keys).toContain('platform_admin:wallet_admins');
    expect(keys).toContain('platform_admin:passbook_platform_admins');
  });

  describe.each([
    [
      'rename_ldap',
      (h: ReturnType<typeof legacy>) => h.pocket.s.ldap.add('g-admins'),
      'platform_admin',
      'rename_ldap',
    ],
    [
      'rename_shared',
      (h: ReturnType<typeof legacy>) =>
        h.pocket.s.meta.set('g-users', {
          friendly: 'u',
          createdAt: 0,
          claims: [],
          clients: [CLIENT, 'a', 'b'],
        }),
      'users',
      'rename_shared:2',
    ],
    [
      'rename_unadoptable',
      (h: ReturnType<typeof legacy>) =>
        h.pocket.s.meta.set('g-console', {
          friendly: 'c',
          createdAt: 0,
          claims: [{ key: 'plan', value: 'x' }],
          clients: [],
        }),
      'console',
      'rename_unadoptable',
    ],
  ])('refuses a rename: %s', (_n, arrange, role, reason) => {
    it('plans it blocked and sends no PUT', async () => {
      const h = legacy();
      arrange(h);
      // A blocked writable role still gets its new group made, so its row says create; protected ones are used as found.
      expect((await status(h))?.find((r) => r.role === role)).toMatchObject({
        action: role === 'console' ? 'create' : 'blocked',
        reason,
      });
      const res = await h.api.placeRoleGroups(run('b1', { rename: true }));
      if (role === 'console') expect(res.roles.console).toBe('created');
      else {
        expect(res.roles[role]).toBe('missing');
        const keys = (await rows('idp_groups')).map((g) => g.key);
        expect(keys.filter((k) => String(k).startsWith(`${role}`))).toEqual([]);
      }
      expect(
        puts(h).some((p) =>
          p.path.endsWith(
            role === 'console' ? '/g-console' : role === 'users' ? '/g-users' : '/g-admins',
          ),
        ),
      ).toBe(false);
    });
  });

  it('refuses to rename a group already recorded under its old name', async () => {
    const h = legacy();
    await recordRoleGroup(env.DB, {
      key: 'platform_admin:wallet_admins',
      groupId: 'g-admins',
      name: 'wallet_admins',
      ref: 'old',
      at: 1,
    });
    expect((await status(h))?.find((r) => r.role === 'platform_admin')).toMatchObject({
      action: 'blocked',
      reason: 'rename_recorded',
    });
    await h.api.placeRoleGroups(run('rr', { rename: true }));
    expect(puts(h).some((p) => p.path.endsWith('/g-admins'))).toBe(false);
  });

  it('re-checks at apply: a group shared after the plan is not renamed', async () => {
    const h = legacy();
    let gets = 0;
    h.pocket.s.hook = async (method, path) => {
      if (method === 'GET' && path.endsWith('/g-admins') && ++gets === 2)
        h.pocket.s.meta.set('g-admins', {
          friendly: 'a',
          createdAt: 0,
          claims: [],
          clients: ['x'],
        });
    };
    await expect(h.api.placeRoleGroups(run('c1', { rename: true }))).rejects.toMatchObject({
      code: 'IDP_CONFLICT',
    });
    expect(puts(h)).toEqual([]);
    expect(await rows('idp_groups')).toEqual([]);
  });

  it.each([
    [
      'claims',
      (h: ReturnType<typeof legacy>) =>
        h.pocket.s.meta.get('g-admins')?.claims.push({ key: 'passbook_x', value: '1' }),
    ],
    [
      'allowed clients',
      (h: ReturnType<typeof legacy>) => h.pocket.s.meta.get('g-admins')?.clients.push(CLIENT),
    ],
    ['the LDAP flag', (h: ReturnType<typeof legacy>) => h.pocket.s.ldap.add('g-admins')],
    [
      'the members',
      (h: ReturnType<typeof legacy>) =>
        h.pocket.s.users.set('u1', {
          ...h.pocket.s.users.get('key-user'),
          groups: ['g-admins'],
        } as never),
    ],
  ])('stops on drift when the read-back changed %s', async (_n, drift) => {
    const h = legacy();
    h.pocket.s.meta.set('g-admins', { friendly: 'a', createdAt: 0, claims: [], clients: [] });
    h.pocket.s.afterGroupPut = (gid) => {
      if (gid === 'g-admins') drift(h);
    };
    await expect(h.api.placeRoleGroups(run('x1', { rename: true }))).rejects.toMatchObject({
      code: 'IDP_DRIFT',
    });
    expect(await rows('idp_groups')).toEqual([]);
  });

  it('answers a 409 as a conflict and records nothing', async () => {
    const h = legacy();
    h.pocket.s.failWith = { match: /^PUT .*user-groups\/g-admins$/, status: 409 };
    await expect(h.api.placeRoleGroups(run('x2', { rename: true }))).rejects.toMatchObject({
      code: 'IDP_CONFLICT',
    });
    expect(await rows('idp_groups')).toEqual([]);
  });

  it('stops when frozen, before any PUT', async () => {
    const h = legacy();
    await h.api.freeze('check', run('f0'));
    h.pocket.s.seen.length = 0;
    await expect(h.api.placeRoleGroups(run('f1', { rename: true }))).rejects.toMatchObject({
      code: 'IDP_FROZEN',
    });
    expect(puts(h)).toEqual([]);
  });

  it('stops a rename when a freeze lands mid call', async () => {
    const h = legacy();
    let frozen = false;
    h.pocket.s.hook = async () => {
      if (frozen) return;
      frozen = true;
      await env.DB.prepare(
        "INSERT INTO idp_freezes (at, reason, actor) VALUES (1, 'x', 'o')",
      ).run();
    };
    await expect(h.api.placeRoleGroups(run('f2', { rename: true }))).rejects.toMatchObject({
      code: 'IDP_FROZEN',
    });
    expect(puts(h)).toEqual([]);
  });

  it('a key or a system job gets no rename, as with no flag', async () => {
    for (const actor of [
      { kind: 'key' as const, id: 'k1' },
      { kind: 'system' as const, job: 'j1' },
    ]) {
      await resetLedger();
      const h = legacy();
      await h.api.placeRoleGroups(run(`a-${actor.kind}`, { rename: true, actor } as never));
      expect(puts(h)).toEqual([]);
      const keys = (await rows('idp_groups')).map((g) => g.key);
      expect(
        keys.filter((k) => String(k).startsWith('platform_admin') || String(k).startsWith('users')),
      ).toEqual([]);
    }
  });

  it('a person gets the rename', async () => {
    const h = legacy();
    await h.api.placeRoleGroups(run('pp', { rename: true }));
    expect(puts(h).length).toBeGreaterThan(0);
  });

  it('sends the friendly name as read, null stays null', async () => {
    const h = legacy();
    h.pocket.s.meta.set('g-admins', {
      friendly: null,
      createdAt: 0,
      claims: [],
      clients: [],
    } as never);
    await h.api.placeRoleGroups(run('fn', { rename: true }));
    const put = puts(h).find((p) => p.path.endsWith('/g-admins'));
    expect(put?.body).toEqual({ name: 'passbook_platform_admins', friendlyName: null });
  });

  it('heals when recording failed after the PUT: the next plan uses the new name', async () => {
    const h = legacy();
    await env.DB.prepare(
      "CREATE TRIGGER fail_record BEFORE INSERT ON idp_groups WHEN NEW.key = 'platform_admin:passbook_platform_admins' BEGIN SELECT RAISE(ABORT, 'boom'); END",
    ).run();
    await expect(h.api.placeRoleGroups(run('rf', { rename: true }))).rejects.toThrow();
    await env.DB.prepare('DROP TRIGGER fail_record').run();
    expect((await status(h))?.find((r) => r.role === 'platform_admin')).toMatchObject({
      action: 'use',
    });
    await h.api.placeRoleGroups(run('rf2', { rename: true }));
    expect(
      (await rows('idp_groups')).find((g) => g.key === 'platform_admin:passbook_platform_admins'),
    ).toMatchObject({ group_id: 'g-admins' });
  });

  it('a name taken between the check and the PUT is a conflict and records nothing', async () => {
    const h = legacy();
    h.pocket.s.failWith = { match: /^PUT .*user-groups\/g-users$/, status: 409 };
    await expect(h.api.placeRoleGroups(run('tk', { rename: true }))).rejects.toMatchObject({
      code: 'IDP_CONFLICT',
    });
    expect((await rows('idp_groups')).map((g) => g.key)).not.toContain('users:passbook_users');
  });

  it('a pending console intent is a conflict, never taken over', async () => {
    const h = legacy();
    await env.DB.prepare(
      "INSERT INTO idp_groups (key, kind, state, name, friendly_name, created_by_binding, ref, created_at) VALUES ('console', 'role', 'pending', 'passbook_console', NULL, 1, 'old', 1)",
    ).run();
    await expect(h.api.placeRoleGroups(run('pc', { rename: true }))).rejects.toMatchObject({
      code: 'IDP_CONFLICT',
    });
    expect(puts(h).some((p) => p.path.endsWith('/g-console'))).toBe(false);
  });
});
