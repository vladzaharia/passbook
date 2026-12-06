import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { axe } from 'vitest-axe';
import { oneOrgAccess, platformAdminAccess, staffOnlyAccess } from './access-fixtures.ts';
import { AccessSummary, accessCount } from './index.ts';

describe('AccessSummary', () => {
  it('lists platform rows, then organizations with plan, roles and staff chip', () => {
    const { container } = render(<AccessSummary access={platformAdminAccess} />);
    const platform = container.querySelectorAll('[data-platform-role]');
    expect([...platform].map((n) => n.getAttribute('data-platform-role'))).toEqual([
      'platform_admin',
      'developer',
      'console',
      'personal',
      'beta',
    ]);
    expect(screen.getByText('All organizations')).toBeInTheDocument();
    expect(screen.getByText('Test only')).toBeInTheDocument();
    expect(screen.getByText('Season Pass')).toBeInTheDocument();
    expect(accessCount(platformAdminAccess)).toBe(9);
  });

  it('shows a staff-only link as the station chip with no level', () => {
    const { container } = render(<AccessSummary access={staffOnlyAccess} />);
    expect(container.querySelector('[data-staff-chip="door"]')).toHaveTextContent('Door');
    expect(container.querySelector('[data-role-chip]')).toBeNull();
  });

  it('expands a row to area levels, with one org open from the start', async () => {
    render(<AccessSummary access={oneOrgAccess} />);
    const row = screen.getByRole('button', { name: /Northfield Museum/ });
    expect(row).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Passes').closest('[data-level]')).toHaveAttribute(
      'data-level',
      'view',
    );
    await userEvent.click(row);
    expect(row).toHaveAttribute('aria-expanded', 'false');
  });

  it('keeps rows closed when there are several organizations', async () => {
    render(<AccessSummary access={platformAdminAccess} />);
    const row = screen.getByRole('button', { name: /Harbor & Pine Events/ });
    expect(row).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(row);
    const list = row.closest('li');
    expect(list && within(list).getByText('Integrations')).toBeInTheDocument();
  });

  it('renders no time or Since line when the server has none', () => {
    const access = {
      ...staffOnlyAccess,
      platform: staffOnlyAccess.platform.map((p) => ({ ...p, since: null })),
      orgs: staffOnlyAccess.orgs.map((o) => ({ ...o, via: { ...o.via, at: null } })),
    };
    const { container } = render(<AccessSummary access={access} />);
    expect(screen.queryByText(/Since/)).toBeNull();
    expect(container.querySelector('time')).toBeNull();
  });

  it('words the how line per kind and dates it in the shared format', async () => {
    const { container } = render(<AccessSummary access={platformAdminAccess} />);
    const lines = [...container.querySelectorAll('li[data-open] p')].map((p) => p.textContent);
    expect(lines.some((t) => /^Invited\s*Joined \w{3} \d/.test(t ?? ''))).toBe(true);
    expect(lines.some((t) => /^Personal organization\s*Created /.test(t ?? ''))).toBe(true);
    expect(lines.some((t) => /^Sponsored developer\s*Joined /.test(t ?? ''))).toBe(true);
  });

  it('names a badge-only staff org "Staff badge" with no date', () => {
    const [org] = staffOnlyAccess.orgs;
    if (!org?.staff) throw new Error('fixture');
    const access = {
      ...staffOnlyAccess,
      orgs: [{ ...org, staff: { ...org.staff, via: 'badge' as const } }],
    };
    const { container } = render(<AccessSummary access={access} />);
    const line = container.querySelector('li[data-open] p');
    expect(line).toHaveTextContent('Staff badge');
    expect(line?.querySelector('time')).toBeNull();
  });

  it('toggles an org row from the keyboard', async () => {
    render(<AccessSummary access={platformAdminAccess} />);
    const row = screen.getByRole('button', { name: /Harbor & Pine Events/ });
    row.focus();
    await userEvent.keyboard('{Enter}');
    expect(row).toHaveAttribute('aria-expanded', 'true');
    await userEvent.keyboard(' ');
    expect(row).toHaveAttribute('aria-expanded', 'false');
  });

  it('has no axe violations', async () => {
    const { container } = render(<AccessSummary access={platformAdminAccess} />);
    expect((await axe(container)).violations).toEqual([]);
  });
});
