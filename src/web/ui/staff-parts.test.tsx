import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BadgeStateChip } from './badge-state-chip.tsx';
import { HourMeter } from './hour-meter.tsx';
import { LevelGlyph } from './level-glyph.tsx';
import { StaffIdentity } from './staff-identity.tsx';

describe('LevelGlyph', () => {
  it('labels the level and lights bars up to it', () => {
    const { container } = render(<LevelGlyph level="medium" />);
    expect(screen.getByRole('img', { name: /Sign-in level/ })).toHaveAttribute(
      'data-level',
      'medium',
    );
    expect(container.querySelectorAll('rect')).toHaveLength(4);
    expect(container.querySelectorAll('rect[data-on]')).toHaveLength(2);
  });
});

describe('HourMeter', () => {
  it('goes ok, warn, full', () => {
    const { rerender } = render(<HourMeter used={1} limit={20} />);
    expect(screen.getByRole('meter')).toHaveAttribute('data-tone', 'ok');
    rerender(<HourMeter used={15} limit={20} />);
    expect(screen.getByRole('meter')).toHaveAttribute('data-tone', 'warn');
    rerender(<HourMeter used={20} limit={20} />);
    expect(screen.getByRole('meter')).toHaveAttribute('data-tone', 'full');
  });
});

describe('BadgeStateChip', () => {
  it('uses step dots for onboarding states, with an accessible step', () => {
    render(<BadgeStateChip state="claimed" />);
    expect(screen.getByRole('img', { name: /step 2 of 4/ })).toBeInTheDocument();
  });
  it('shows No badge when there is none', () => {
    render(<BadgeStateChip state={undefined} />);
    expect(screen.getByText('No badge')).toBeInTheDocument();
  });
});

describe('StaffIdentity', () => {
  it('shows the name, role and presence', () => {
    // biome-ignore lint/a11y/useValidAriaRole: a staff role, not an ARIA role
    render(<StaffIdentity name="Sam K." role="manager" presence="live" meta="Linked" />);
    expect(screen.getByText('Sam K.')).toBeInTheDocument();
    expect(screen.getByText('Linked')).toBeInTheDocument();
    expect(screen.getByText('Manager')).toBeInTheDocument();
    expect(screen.getByText(/Scanning now/)).toHaveClass('sr-only');
  });
  it('names each presence state', () => {
    const props = (role: 'door' | 'desk', presence?: 'locked' | 'disabled') => ({
      name: 'Sam K.',
      role,
      presence,
    });
    const { container, rerender } = render(<StaffIdentity {...props('door', 'locked')} />);
    expect(screen.getByText('Door')).toBeInTheDocument();
    expect(screen.getByText(/Locked today/)).toBeInTheDocument();
    expect(container.querySelector('[data-presence="locked"]')).not.toBeNull();
    rerender(<StaffIdentity {...props('desk', 'disabled')} />);
    expect(screen.getByText('Desk')).toBeInTheDocument();
    expect(screen.getByText(/Disabled/)).toBeInTheDocument();
    expect(container.querySelector('[data-presence]')).toBeNull();
    rerender(<StaffIdentity {...props('desk')} />);
    expect(screen.queryByText(/Disabled|Locked|Scanning/)).toBeNull();
  });
});
