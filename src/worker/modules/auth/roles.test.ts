import { describe, expect, it, vi } from 'vitest';
import { rolesFromGroups } from './service.ts';

const env = {
  OIDC_PLATFORM_ADMIN_GROUP: 'wallet_admins',
  OIDC_ADMIN_GROUP: 'wallet_org_admins',
  OIDC_DEVELOPER_GROUP: 'passbook_developers',
  OIDC_USER_GROUP: 'wallet_users',
  OIDC_PERSONAL_GROUP: 'passbook_personal',
  OIDC_BETA_GROUP: 'passbook_beta',
};

describe('rolesFromGroups', () => {
  it('maps each configured group to its roles', () => {
    expect(rolesFromGroups(env, ['wallet_admins'], undefined, undefined, true)).toEqual([
      'admin',
      'user',
      'developer',
      'console',
      'beta',
    ]);
    expect(rolesFromGroups(env, ['wallet_org_admins'])).toEqual(['user', 'console']);
    expect(rolesFromGroups(env, ['passbook_developers'])).toEqual(['user', 'developer']);
    expect(rolesFromGroups(env, ['wallet_users'])).toEqual(['user']);
  });

  it('combines groups, platform admin implying developer and console', () => {
    expect(rolesFromGroups(env, ['wallet_users', 'passbook_developers'])).toEqual([
      'user',
      'developer',
    ]);
    expect(rolesFromGroups(env, ['passbook_developers', 'wallet_org_admins'])).toEqual([
      'user',
      'developer',
      'console',
    ]);
  });

  it('matches names exactly: no case folding, no hyphen form, no trimming', () => {
    expect(rolesFromGroups(env, ['passbook-developers', 'wallet-admins', 'wallet-users'])).toEqual(
      [],
    );
    expect(rolesFromGroups(env, ['Wallet_Admins', 'PASSBOOK_DEVELOPERS', 'Wallet Admins'])).toEqual(
      [],
    );
    expect(rolesFromGroups(env, ['passbook_developers ', ' wallet_admins'])).toEqual([]);
    expect(rolesFromGroups(env, ['wallet_admin', 'walletadmins', 'passbook_developer'])).toEqual(
      [],
    );
  });

  it('grants nothing for unset variables', () => {
    expect(rolesFromGroups({}, ['wallet_admins', 'passbook_developers'])).toEqual([]);
    expect(rolesFromGroups({ OIDC_DEVELOPER_GROUP: '' }, [''])).toEqual([]);
  });

  it('grants nothing for a near miss and logs the group names only', () => {
    const warn = vi.fn();
    expect(rolesFromGroups(env, ['wallet-admins', 'Passbook_Developers'], { warn })).toEqual([]);
    expect(warn).toHaveBeenCalledWith('auth.oidc_group_near_miss', {
      code: 'GROUP_NEAR_MISS',
      received: 'wallet-admins',
      configured: 'wallet_admins',
    });
    expect(warn).toHaveBeenCalledWith('auth.oidc_group_near_miss', {
      code: 'GROUP_NEAR_MISS',
      received: 'Passbook_Developers',
      configured: 'passbook_developers',
    });
    warn.mockClear();
    expect(rolesFromGroups(env, ['wallet_admins'], { warn }, undefined, true)).toHaveLength(5);
    expect(warn).not.toHaveBeenCalled();
  });

  describe('rename window: comma lists of exact names', () => {
    const both = {
      OIDC_PLATFORM_ADMIN_GROUP: 'wallet_admins,passbook_platform_admins',
      OIDC_ADMIN_GROUP: 'wallet_org_admins, passbook_console',
      OIDC_DEVELOPER_GROUP: 'passbook_developers',
      OIDC_USER_GROUP: 'wallet_users,passbook_users',
    };

    it('each alias grants its own variable role and no other', () => {
      for (const name of ['wallet_admins', 'passbook_platform_admins'])
        expect(rolesFromGroups(both, [name], undefined, undefined, true)).toEqual([
          'admin',
          'user',
          'developer',
          'console',
          'beta',
        ]);
      for (const name of ['wallet_org_admins', 'passbook_console'])
        expect(rolesFromGroups(both, [name])).toEqual(['user', 'console']);
      for (const name of ['wallet_users', 'passbook_users'])
        expect(rolesFromGroups(both, [name])).toEqual(['user']);
    });

    it('matches each alias exactly and warns on a near miss of any alias', () => {
      const warn = vi.fn();
      expect(
        rolesFromGroups(both, ['passbook-console', 'passbook_platform_admin', 'Passbook_Users'], {
          warn,
        }),
      ).toEqual([]);
      expect(warn).toHaveBeenCalledWith('auth.oidc_group_near_miss', {
        code: 'GROUP_NEAR_MISS',
        received: 'passbook-console',
        configured: 'passbook_console',
      });
      expect(warn).toHaveBeenCalledWith('auth.oidc_group_near_miss', {
        code: 'GROUP_NEAR_MISS',
        received: 'Passbook_Users',
        configured: 'passbook_users',
      });
    });

    it('ignores empty entries; a lone comma grants nothing', () => {
      expect(rolesFromGroups({ OIDC_USER_GROUP: ',wallet_users,' }, ['wallet_users'])).toEqual([
        'user',
      ]);
      expect(rolesFromGroups({ OIDC_USER_GROUP: ',' }, [''])).toEqual([]);
    });
  });

  describe('OIDC_PLATFORM_ADMIN_SUBJECTS', () => {
    const pinned = { ...env, OIDC_PLATFORM_ADMIN_SUBJECTS: 'sub-a, sub-b' };

    it('a live grant makes a group member admin; no pin is needed', () => {
      expect(rolesFromGroups(env, ['wallet_admins'], undefined, 'anyone', true)).toContain('admin');
      expect(
        rolesFromGroups(
          { ...env, OIDC_PLATFORM_ADMIN_SUBJECTS: '' },
          ['wallet_admins'],
          undefined,
          's',
          true,
        ),
      ).toContain('admin');
      expect(rolesFromGroups(pinned, ['wallet_admins'], undefined, 'sub-z', true)).toContain(
        'admin',
      );
    });

    it('the group alone is not admin: an empty pin and no grant grant nothing', () => {
      expect(rolesFromGroups(env, ['wallet_admins'], undefined, 'anyone')).toEqual([]);
      expect(
        rolesFromGroups({ ...env, OIDC_PLATFORM_ADMIN_SUBJECTS: '' }, ['wallet_admins']),
      ).toEqual([]);
      expect(rolesFromGroups(env, ['wallet_admins', 'wallet_users'], undefined, 'x')).toEqual([
        'user',
      ]);
    });

    it('a grant without the group is not admin', () => {
      expect(rolesFromGroups(env, ['wallet_users'], undefined, 'x', true)).toEqual(['user']);
    });

    it('a listed subject in the group is admin', () => {
      expect(rolesFromGroups(pinned, ['wallet_admins'], undefined, 'sub-b')).toEqual([
        'admin',
        'user',
        'developer',
        'console',
        'beta',
      ]);
    });

    it('a group member who is not listed (or has no subject) is not admin and gets nothing implied', () => {
      expect(rolesFromGroups(pinned, ['wallet_admins'], undefined, 'sub-z')).toEqual([]);
      expect(rolesFromGroups(pinned, ['wallet_admins'])).toEqual([]);
      expect(
        rolesFromGroups(pinned, ['wallet_admins', 'wallet_users'], undefined, 'sub-z'),
      ).toEqual(['user']);
    });

    it('a listed subject outside the group is not admin', () => {
      expect(rolesFromGroups(pinned, ['wallet_users'], undefined, 'sub-a')).toEqual(['user']);
    });
  });

  describe('a name configured in more than one variable', () => {
    const dup = { ...env, OIDC_USER_GROUP: 'wallet_users,wallet_admins' };

    it('grants only the lowest role and warns with a stable code', () => {
      const warn = vi.fn();
      expect(rolesFromGroups(dup, ['wallet_admins'], { warn })).toEqual(['user']);
      expect(warn).toHaveBeenCalledWith('auth.oidc_group_duplicate', {
        code: 'GROUP_CONFIGURED_TWICE',
        configured: 'wallet_admins',
        variables: ['OIDC_USER_GROUP', 'OIDC_PLATFORM_ADMIN_GROUP'],
      });
    });

    it('leaves the other names alone and stays quiet when the claim lacks the name', () => {
      const warn = vi.fn();
      expect(rolesFromGroups(dup, ['wallet_org_admins'], { warn })).toEqual(['user', 'console']);
      expect(warn).not.toHaveBeenCalled();
    });
  });

  describe('beta group', () => {
    it('never signs in alone', () => {
      expect(rolesFromGroups(env, ['passbook_beta'])).toEqual([]);
    });

    it('adds beta beside any group that signs in', () => {
      expect(rolesFromGroups(env, ['wallet_users', 'passbook_beta'])).toEqual(['user', 'beta']);
      expect(rolesFromGroups(env, ['passbook_developers', 'passbook_beta'])).toEqual([
        'user',
        'developer',
        'beta',
      ]);
      expect(rolesFromGroups(env, ['passbook_personal', 'passbook_beta'])).toEqual([
        'user',
        'personal',
        'beta',
      ]);
    });

    it('is implied by a granted platform admin without the group', () => {
      expect(rolesFromGroups(env, ['wallet_admins'], undefined, undefined, true)).toContain('beta');
      expect(rolesFromGroups(env, ['wallet_admins'], undefined, 'nobody')).toEqual([]);
    });

    it('matches exactly and is off when unset', () => {
      expect(rolesFromGroups(env, ['wallet_users', 'Passbook_Beta'])).toEqual(['user']);
      expect(
        rolesFromGroups({ ...env, OIDC_BETA_GROUP: undefined }, ['wallet_users', 'passbook_beta']),
      ).toEqual(['user']);
    });
  });

  describe('personal group', () => {
    it('alone signs in as user and personal', () => {
      expect(rolesFromGroups(env, ['passbook_personal'])).toEqual(['user', 'personal']);
      expect(rolesFromGroups(env, [])).toEqual([]);
    });

    it('adds personal beside developer, console or user', () => {
      expect(rolesFromGroups(env, ['passbook_developers', 'passbook_personal'])).toEqual([
        'user',
        'developer',
        'personal',
      ]);
      expect(rolesFromGroups(env, ['wallet_org_admins', 'passbook_personal'])).toEqual([
        'user',
        'console',
        'personal',
      ]);
      expect(rolesFromGroups(env, ['wallet_users', 'passbook_personal'])).toEqual([
        'user',
        'personal',
      ]);
    });

    it('is not needed by platform admins and adds nothing without the group', () => {
      expect(rolesFromGroups(env, ['wallet_admins'], undefined, undefined, true)).toEqual([
        'admin',
        'user',
        'developer',
        'console',
        'beta',
      ]);
      expect(rolesFromGroups(env, ['passbook_developers'])).not.toContain('personal');
    });

    it('matches exactly and takes a comma list', () => {
      const list = { ...env, OIDC_PERSONAL_GROUP: 'old_personal, passbook_personal' };
      expect(rolesFromGroups(list, ['wallet_users', 'old_personal'])).toContain('personal');
      expect(rolesFromGroups(env, ['wallet_users', 'Passbook_Personal'])).toEqual(['user']);
      expect(rolesFromGroups({ ...env, OIDC_PERSONAL_GROUP: '' }, ['wallet_users', ''])).toEqual([
        'user',
      ]);
    });

    it('grants only the lowest role of a name configured twice', () => {
      const warn = vi.fn();
      const twice = { ...env, OIDC_PERSONAL_GROUP: 'wallet_users' };
      expect(rolesFromGroups(twice, ['wallet_users'], { warn })).toEqual(['user']);
      expect(warn).toHaveBeenCalledWith('auth.oidc_group_duplicate', {
        code: 'GROUP_CONFIGURED_TWICE',
        configured: 'wallet_users',
        variables: ['OIDC_USER_GROUP', 'OIDC_PERSONAL_GROUP'],
      });
    });
  });
});
