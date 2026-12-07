import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SidebarFoot } from './sidebar-foot.tsx';

const state = vi.hoisted(() => ({
  scope: { kind: 'org', orgId: 'o1' } as { kind: string; orgId?: string },
  caps: ['org:read'] as string[],
}));
vi.mock('@tanstack/react-router', () => ({
  Link: ({
    children,
    to,
    params,
  }: {
    children: unknown;
    to: string;
    params?: { orgId: string };
  }) => <a href={params ? to.replace('$orgId', params.orgId) : to}>{children as never}</a>,
}));
vi.mock('../../lib/org-filter.tsx', () => ({
  useAdminScope: () => state.scope,
  useOrgScope: () => ({ membership: { revokedAt: null, capabilities: state.caps } }),
}));
vi.mock('../../lib/workbench-bridge.ts', () => ({ useWorkbenchBridge: () => null }));
vi.mock('../lesson/catalog.ts', () => ({ REHEARSAL_ON: true }));

describe('rehearsal sidebar entry', () => {
  it('links an org member who may read the org', () => {
    state.scope = { kind: 'org', orgId: 'o1' };
    state.caps = ['org:read'];
    render(<SidebarFoot />);
    expect(screen.getByRole('link', { name: /rehearsal/i }).getAttribute('href')).toBe(
      '/admin/o/o1/rehearsal',
    );
  });

  it('hides it from a member without org:read', () => {
    state.scope = { kind: 'org', orgId: 'o1' };
    state.caps = ['passes:read'];
    const { container } = render(<SidebarFoot />);
    expect(container).toBeEmptyDOMElement();
  });

  it('hides it from a Billing-only member, as the page refuses them', () => {
    state.scope = { kind: 'org', orgId: 'o1' };
    state.caps = ['org:read', 'billing:read'];
    const { container } = render(<SidebarFoot />);
    expect(container).toBeEmptyDOMElement();
  });

  it('keeps it for an admin with billing too', () => {
    state.scope = { kind: 'org', orgId: 'o1' };
    state.caps = ['org:read', 'billing:read', 'passes:read'];
    render(<SidebarFoot />);
    expect(screen.getByRole('link', { name: /rehearsal/i })).toBeTruthy();
  });

  it('links the platform page on a platform scope', () => {
    state.scope = { kind: 'platform' };
    state.caps = [];
    render(<SidebarFoot />);
    expect(screen.getByRole('link', { name: /rehearsal/i }).getAttribute('href')).toBe(
      '/admin/platform/rehearsal',
    );
  });
});
