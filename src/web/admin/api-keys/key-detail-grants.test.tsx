import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { json, membershipFixture, renderApp } from '@/web/lib/test-utils.tsx';

afterEach(() => vi.unstubAllGlobals());

const base = {
  id: 'k1',
  orgId: 'o1',
  name: 'Deploy job',
  prefix: 'abc123',
  secretPrefix: 'pb_test_demo01',
  scopes: ['passes:read', 'api-keys:write'],
  mode: 'live',
  createdBy: 'u1',
  createdByName: 'Ada Lovelace',
  createdAt: Date.now() - 86_400_000,
  lastUsedAt: null,
  expiresAt: null,
  revokedAt: null,
  kind: 'service',
  roles: [],
  retireAt: null,
  ipAllow: [],
  templateIds: [],
  orgName: 'North',
  passStyles: [],
  rateTier: null,
  parentKeyId: null,
  rotatedFrom: null,
  lastIpPrefix: null,
  parent: null,
  replacedBy: null,
  childCount: 0,
  grants: { members: 0, invitations: 0 },
};
const manager = membershipFixture('o1', {
  orgName: 'North',
  roles: ['org_admin'],
  capabilities: ['org:read', 'integrations:read', 'integrations:manage'],
});

describe('API key revoke with grants', () => {
  it('offers to remove what the key added only when it added something', async () => {
    const calls: string[] = [];
    const open = async (grants: { members: number; invitations: number }) => {
      await renderApp('/admin/o/o1/api-keys/k1', {
        session: 'user',
        memberships: [manager],
        handlers: {
          '/api/v1/api-keys/k1': (u, init) => {
            if (init?.method !== 'DELETE') return json({ ...base, grants });
            calls.push(u.search);
            return json({ ok: true });
          },
        },
      });
      await userEvent.setup().click(await screen.findByRole('button', { name: 'Revoke' }));
      return screen.findByRole('alertdialog', { name: 'Revoke Deploy job?' });
    };
    const none = await open({ members: 0, invitations: 0 });
    expect(within(none).queryByRole('checkbox')).toBeNull();
    await userEvent.setup().click(within(none).getByRole('button', { name: 'Cancel' }));
    cleanup();
    const some = await open({ members: 2, invitations: 1 });
    const box = within(some).getByRole('checkbox', {
      name: 'Also remove 2 members and 1 invitation this key added',
    });
    expect(box).not.toBeChecked();
    await userEvent.setup().click(box);
    await userEvent.setup().click(within(some).getByRole('button', { name: 'Revoke' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toContain('grants=revoke');
  });
});
