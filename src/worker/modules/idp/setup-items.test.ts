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
