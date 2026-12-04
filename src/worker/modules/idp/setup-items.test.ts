import { describe, expect, it } from 'vitest';
import { groupsItem } from './setup-items.ts';
import type { SetupStatus } from './types.ts';

const status = (roles: SetupStatus['roles']) => ({ roles }) as SetupStatus;

describe('groupsItem', () => {
  it('shows a users group Set up will create as needed, not blocked', () => {
    const item = groupsItem(status({ platform_admin: 'placed', users: 'create' }));
    expect(item).toMatchObject({
      status: 'needed',
      counts: { placed: 1, total: 2 },
      rows: [
        { key: 'platform_admin', state: 'placed' },
        { key: 'users', state: 'needed' },
      ],
    });
    expect(item.owner).toBeUndefined();
  });

  it('keeps a missing platform admin group an owner step', () => {
    expect(groupsItem(status({ platform_admin: 'missing', users: 'create' }))).toMatchObject({
      status: 'blocked',
      reason: 'admin_group_missing',
      owner: true,
    });
  });

  it('keeps a missing users group blocked when it cannot be created', () => {
    expect(groupsItem(status({ platform_admin: 'placed', users: 'missing' }))).toMatchObject({
      status: 'blocked',
      reason: 'group_missing:users',
      owner: true,
    });
  });
});

describe('groupsItem with a group plan', () => {
  const plan = (rows: NonNullable<SetupStatus['groupPlan']>) => rows;
  const withPlan = (roles: SetupStatus['roles'], groupPlan: SetupStatus['groupPlan']) =>
    ({ roles, groupPlan }) as SetupStatus;

  it('builds a row per role with the real name, action and old name', () => {
    const item = groupsItem(
      withPlan(
        { platform_admin: 'missing', console: 'create', users: 'adopt', developer: 'placed' },
        plan([
          {
            role: 'platform_admin',
            name: 'passbook_platform_admins',
            action: 'rename',
            from: 'wallet_admins',
          },
          { role: 'console', name: 'passbook_console', action: 'create' },
          { role: 'users', name: 'passbook_users', action: 'use' },
          { role: 'developer', name: 'passbook_developer', action: 'done' },
        ]),
      ),
    );
    expect(item.status).toBe('needed');
    expect(item.counts).toEqual({ placed: 1, total: 4 });
    expect(item.rows).toEqual([
      {
        key: 'platform_admin',
        state: 'needed',
        name: 'passbook_platform_admins',
        action: 'rename',
        from: 'wallet_admins',
      },
      { key: 'console', state: 'needed', name: 'passbook_console', action: 'create' },
      { key: 'users', state: 'needed', name: 'passbook_users', action: 'use' },
      { key: 'developer', state: 'placed', name: 'passbook_developer', action: 'done' },
    ]);
  });

  it('is done when every role is placed, kept rows included', () => {
    const item = groupsItem(
      withPlan(
        { platform_admin: 'placed', users: 'placed' },
        plan([
          { role: 'platform_admin', name: 'passbook_platform_admins', action: 'done' },
          { role: 'users', name: 'passbook_users', action: 'keep', from: 'wallet_users' },
        ]),
      ),
    );
    expect(item.status).toBe('done');
  });

  it('keeps a missing platform admin group an owner step even with a plan', () => {
    const item = groupsItem(
      withPlan(
        { platform_admin: 'missing', users: 'placed' },
        plan([
          { role: 'platform_admin', name: 'passbook_platform_admins', action: 'missing' },
          { role: 'users', name: 'passbook_users', action: 'done' },
        ]),
      ),
    );
    expect(item).toMatchObject({ status: 'blocked', reason: 'admin_group_missing', owner: true });
  });

  it('shows a blocked rename on its row without blocking the item', () => {
    const item = groupsItem(
      withPlan(
        { platform_admin: 'placed', console: 'create' },
        plan([
          { role: 'platform_admin', name: 'passbook_platform_admins', action: 'done' },
          {
            role: 'console',
            name: 'passbook_console',
            action: 'blocked',
            from: 'wallet_org_admins',
            reason: 'rename_shared:2',
          },
        ]),
      ),
    );
    expect(item.status).toBe('needed');
    expect(item.rows?.[1]).toMatchObject({
      action: 'blocked',
      reason: 'rename_shared:2',
      from: 'wallet_org_admins',
    });
  });

  it('blocks, as an owner step, on a blocked rename of a protected role', () => {
    const item = groupsItem(
      withPlan(
        { platform_admin: 'missing', users: 'placed' },
        plan([
          {
            role: 'platform_admin',
            name: 'passbook_platform_admins',
            action: 'blocked',
            from: 'wallet_admins',
            reason: 'rename_ldap',
          },
          { role: 'users', name: 'passbook_users', action: 'done' },
        ]),
      ),
    );
    expect(item).toMatchObject({ status: 'blocked', reason: 'rename_ldap', owner: true });
  });

  it('keeps a planned rename of a protected role needed', () => {
    const item = groupsItem(
      withPlan(
        { platform_admin: 'missing' },
        plan([
          {
            role: 'platform_admin',
            name: 'passbook_platform_admins',
            action: 'rename',
            from: 'wallet_admins',
          },
        ]),
      ),
    );
    expect(item.status).toBe('needed');
  });

  it('blocks on a rename the sign-in variable does not accept', () => {
    const item = groupsItem(
      withPlan(
        { users: 'create' },
        plan([{ role: 'users', name: 'passbook_users', action: 'rename', from: 'wallet_users' }]),
      ),
      ['users'],
    );
    expect(item).toMatchObject({ status: 'blocked', reason: 'rename_unsigned:users' });
  });

  it('is the old role list without a plan', () => {
    const item = groupsItem(status({ platform_admin: 'placed', users: 'create' }));
    expect(item.rows).toEqual([
      { key: 'platform_admin', state: 'placed' },
      { key: 'users', state: 'needed' },
    ]);
  });
});
