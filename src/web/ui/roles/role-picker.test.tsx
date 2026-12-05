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
import { toggleRole } from './role-set.ts';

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

  it.each([['Admin', 'Admin covers every role.']])(
    'greys out the other roles when %s is picked',
    async (name, note) => {
      render(<Harness />);
      await userEvent.setup().click(screen.getByRole('checkbox', { name }));
      expect(screen.getByRole('checkbox', { name })).toBeEnabled();
      expect(screen.getByRole('checkbox', { name: 'Issuer' })).toBeDisabled();
      expect(screen.getByRole('status')).toHaveTextContent(note);
      await userEvent.setup().click(screen.getByRole('checkbox', { name }));
      expect(screen.getByRole('checkbox', { name: 'Issuer' })).toBeEnabled();
      expect(screen.queryByRole('status')).toBeNull();
    },
  );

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
    expect(screen.getByText('Included from Backstage')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Designer' })).toBeEnabled();
    expect(screen.getAllByRole('checkbox')).toHaveLength(4);
  });

  it('says add-ons are included in Admin', () => {
    render(<RolePicker roles={['org_admin']} onChange={() => {}} catalog={catalog} />);
    expect(
      screen.getByText('Included in Admin', { selector: '#role-template_author-blurb' }),
    ).toBeInTheDocument();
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
    expect(screen.getByText('+2')).toBeInTheDocument();
  });

  it('says None without roles and renders a chip', () => {
    render(<RoleSummary roles={[]} />);
    expect(screen.getByText('None')).toBeInTheDocument();
    render(<RoleChip value="manager" />);
    expect(screen.getByText('Manager')).toBeInTheDocument();
  });
});
