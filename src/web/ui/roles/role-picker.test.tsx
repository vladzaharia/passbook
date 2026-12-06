import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { axe } from 'vitest-axe';
import type { OrgRole } from '@/shared/contracts/org-membership.ts';
import type { OrgRoleCatalog, OrgRoleInfo } from '@/shared/contracts/org-roles.ts';
import { ROLE_BLURBS } from '@/shared/copy/org-roles.ts';
import { RoleChip, RoleSummary } from './role-chip.tsx';
import { RolePicker } from './role-picker.tsx';
import { levelOf, toggleRole } from './role-set.ts';

function Harness({ start = [] as OrgRole[] }) {
  const [roles, setRoles] = useState<OrgRole[]>(start);
  return <RolePicker roles={roles} onChange={setRoles} />;
}

describe('toggleRole', () => {
  it('lets Admin replace the rest and one level replace another', () => {
    expect(toggleRole(['template_author'], 'org_admin', true)).toEqual(['org_admin']);
    expect(toggleRole(['pass_operator', 'billing'], 'read_only', true)).toEqual([
      'billing',
      'read_only',
    ]);
    expect(toggleRole(['org_admin'], 'billing', true)).toEqual(['billing']);
    expect(toggleRole(['pass_operator'], 'template_author', true)).toEqual([
      'pass_operator',
      'template_author',
    ]);
    expect(toggleRole(['org_admin'], 'org_admin', false)).toEqual([]);
  });
});

describe('RolePicker', () => {
  it('shows each role with its line from the role definitions', () => {
    render(<Harness />);
    for (const blurb of Object.values(ROLE_BLURBS)) {
      expect(screen.getByText(blurb)).toBeInTheDocument();
    }
    expect(screen.getAllByRole('checkbox')).toHaveLength(8);
  });

  it('shows add-ons checked and disabled under Admin, and a level replaces it in one click', async () => {
    render(<Harness />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('checkbox', { name: 'Admin' }));
    const addOn = screen.getByRole('checkbox', { name: 'Billing' });
    expect(addOn).toBeChecked();
    expect(addOn).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: 'Issuer' })).toBeEnabled();
    expect(screen.queryByRole('status')).toBeNull();
    await user.click(screen.getByRole('checkbox', { name: 'Issuer' }));
    expect(screen.getByRole('checkbox', { name: 'Issuer' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Admin' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Billing' })).not.toBeChecked();
  });

  it('groups the levels and the add-ons', () => {
    render(<Harness />);
    expect(screen.getByRole('group', { name: 'Level' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Add-ons' })).toBeInTheDocument();
  });

  it('picking Admin clears the roles already chosen', async () => {
    render(<Harness start={['pass_operator', 'template_author']} />);
    await userEvent.setup().click(screen.getByRole('checkbox', { name: 'Admin' }));
    expect(screen.getByRole('checkbox', { name: 'Issuer' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Admin' })).toBeChecked();
  });

  it('has no axe violations', async () => {
    const { container } = render(<Harness start={['org_admin']} />);
    expect((await axe(container)).violations).toEqual([]);
  });
});

const info = (role: OrgRole, over: Partial<OrgRoleInfo> = {}): OrgRoleInfo => ({
  role,
  label: role,
  summary: `${role} line`,
  rank: 0,
  capabilities: [],
  requiresAdvanced: false,
  available: true,
  includedFrom: null,
  ...over,
});

describe('RolePicker with a catalogue', () => {
  const catalog: OrgRoleCatalog = {
    orgId: 'o1',
    levels: [info('org_admin', { label: 'Admin' }), info('read_only', { label: 'Viewer' })],
    addOns: [
      info('billing', {
        label: 'Billing',
        available: false,
        includedFrom: { id: 'premium', name: 'Backstage' },
      }),
      info('template_author', { label: 'Designer' }),
    ],
  };

  it('disables a role the plan lacks and names the plan', () => {
    render(<RolePicker roles={[]} onChange={() => {}} catalog={catalog} />);
    expect(screen.getByRole('checkbox', { name: 'Billing' })).toBeDisabled();
    expect(document.getElementById('role-billing-blurb')).toHaveTextContent(
      'Included from Backstage',
    );
    expect(screen.getByRole('checkbox', { name: 'Designer' })).toBeEnabled();
    expect(screen.getAllByRole('checkbox')).toHaveLength(4);
  });

  it('says add-ons are included in Admin', () => {
    render(<RolePicker roles={['org_admin']} onChange={() => {}} catalog={catalog} />);
    expect(
      screen.getByText('Included in Admin', { selector: '#role-template_author-blurb' }),
    ).toBeInTheDocument();
  });

  it('keeps a held role the plan no longer allows enabled so it can be removed', () => {
    render(<RolePicker roles={['billing']} onChange={() => {}} catalog={catalog} />);
    expect(screen.getByRole('checkbox', { name: 'Billing' })).toBeEnabled();
  });

  it('says why a role with no plan is locked', () => {
    const none: OrgRoleCatalog = {
      ...catalog,
      addOns: [info('billing', { label: 'Billing', available: false })],
    };
    render(<RolePicker roles={[]} onChange={() => {}} catalog={none} />);
    expect(document.getElementById('role-billing-blurb')).toHaveTextContent('Not on your plan');
  });

  it('links Upgrade to the plan page with the plan in its name', async () => {
    const root = createRootRoute({
      component: () => (
        <RolePicker roles={[]} onChange={() => {}} catalog={catalog} planHref="/admin/o/o1/plan" />
      ),
    });
    const router = createRouter({
      routeTree: root,
      history: createMemoryHistory({ initialEntries: ['/'] }),
    });
    render(<RouterProvider router={router} />);
    await router.load();
    const link = await screen.findByRole('link', { name: 'Upgrade to Backstage' });
    expect(link).toHaveAttribute('href', '/admin/o/o1/plan');
  });

  it('in any mode: Any role is chosen when empty, clears on pick, and Admin does not cover add-ons', async () => {
    const user = userEvent.setup();
    function Any() {
      const [roles, setRoles] = useState<OrgRole[]>([]);
      return <RolePicker roles={roles} onChange={setRoles} any="Any role" legend="Org roles" />;
    }
    render(<Any />);
    const any = screen.getByRole('checkbox', { name: 'Any role' });
    expect(any).toBeChecked();
    expect(any).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: 'Admin' }));
    expect(any).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Billing' })).toBeEnabled();
    expect(screen.getByRole('checkbox', { name: 'Billing' })).not.toBeChecked();
    await user.click(any);
    expect(any).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Admin' })).not.toBeChecked();
  });

  it('keeps roles not held disabled while pending', () => {
    render(<RolePicker roles={['read_only']} onChange={() => {}} pending />);
    expect(screen.getByRole('checkbox', { name: 'Billing' })).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: 'Viewer' })).toBeEnabled();
  });

  it('has no axe violations with a locked row', async () => {
    const { container } = render(<RolePicker roles={[]} onChange={() => {}} catalog={catalog} />);
    expect((await axe(container)).violations).toEqual([]);
  });
});

describe('RoleSummary', () => {
  it('shows the level, add-on icons and the rest as +N', () => {
    const { container } = render(
      <RoleSummary
        roles={[
          'pass_operator',
          'billing',
          'template_author',
          'integration_admin',
          'template_reviewer',
        ]}
        maxAddOns={2}
      />,
    );
    expect(container.querySelector('[data-role-chip="pass_operator"]')).toHaveTextContent('Issuer');
    expect(container.querySelectorAll('[data-role-icon]')).toHaveLength(3);
    const more = screen.getByRole('img', { name: '2 more: Integrations, Approver' });
    expect(more).toHaveAttribute('title', 'Integrations, Approver');
    expect(more).toHaveAttribute('aria-label', '2 more: Integrations, Approver');
  });

  it('shows Admin as the level chip', () => {
    const { container } = render(<RoleSummary roles={['org_admin']} />);
    expect(container.querySelector('[data-role-chip="org_admin"]')).toHaveTextContent('Admin');
  });

  it('takes the highest level when two are held', () => {
    expect(levelOf(['read_only', 'manager'])).toBe('manager');
  });

  it('says None without roles and renders a chip', () => {
    render(<RoleSummary roles={[]} />);
    expect(screen.getByText('None')).toBeInTheDocument();
    render(<RoleChip value="manager" />);
    expect(screen.getByText('Manager')).toBeInTheDocument();
  });
});
