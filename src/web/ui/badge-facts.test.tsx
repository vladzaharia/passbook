import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { EnvBadge, PlanBadge, SdkBadge, TestBadge } from './badge-facts.tsx';

describe('badge facts', () => {
  it('shows the environment name in mono', () => {
    render(<EnvBadge name="$PASSBOOK_KEY" />);
    const badge = screen.getByText('$PASSBOOK_KEY');
    expect(badge).toHaveAttribute('data-badge', 'env');
    expect(badge.className).toContain('font-mono');
  });

  it('says SDK preview in text with the tip', () => {
    render(<SdkBadge lang="go" />);
    const badge = screen.getByText('SDK preview');
    expect(badge).toHaveAttribute('data-lang', 'go');
    expect(badge).toHaveAttribute('title', expect.stringContaining('Not published'));
  });

  it('puts the plan icon beside its name', () => {
    const { container } = render(<PlanBadge plan="starter">Admit One</PlanBadge>);
    expect(screen.getByText('Admit One')).toHaveAttribute('data-badge', 'plan');
    expect(container.querySelector('[data-plan-icon="starter"]')).not.toBeNull();
  });

  it('marks Test with an icon and a warning tone', () => {
    const { container } = render(<TestBadge />);
    const badge = screen.getByText('Test');
    expect(badge.className).toContain('text-warning');
    expect(container.querySelector('svg')).not.toBeNull();
  });
});
