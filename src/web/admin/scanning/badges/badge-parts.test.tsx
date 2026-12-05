import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BadgeStateChip } from '@/web/ui/badge-state-chip.tsx';
import { onboarding, staffBadge } from './badge-fixtures.ts';
import { badgeSteps } from './badge-panel.tsx';
import { firstName, setupCardUrl } from './setup-card.tsx';

const LA = 'America/Los_Angeles';

describe('badge parts', () => {
  it('builds the card link with the code in the fragment only', () => {
    const url = new URL(setupCardUrl('https://passbook.mobile', 'b 1', 'K7MX-4P2R'));
    expect(url.pathname).toBe('/account/badges/setup');
    expect(url.searchParams.get('badge')).toBe('b 1');
    expect(url.search).not.toContain('K7MX');
    expect(url.hash).toBe('#setupCode=K7MX-4P2R');
  });

  it('prints the first name only', () => {
    expect(firstName('Sam Kowalski')).toBe('Sam');
    expect(firstName('  Ada  ')).toBe('Ada');
  });

  it('shows a chip per state, dashed when there is no badge', () => {
    const { container, rerender } = render(<BadgeStateChip state="none" />);
    expect(container.textContent).toBe('No badge');
    for (const [state, label] of [
      ['invited', 'Invited'],
      ['code_expired', 'Code expired'],
      ['review', 'Review'],
    ] as const) {
      rerender(<BadgeStateChip state={state} />);
      expect(container.querySelector(`[data-badge-state="${state}"]`)?.textContent).toContain(
        label,
      );
    }
  });

  it('lists the steps in the org zone, with Not yet for open ones', () => {
    const steps = badgeSteps(
      staffBadge({
        onboarding: onboarding({
          inviteCount: 2,
          wallet: { devices: 2, takeovers: 1, google: false },
          review: true,
        }),
      }),
      LA,
    );
    expect(steps.map((s) => s.id)).toEqual([
      'invited',
      'claimed',
      'pin',
      'wallet',
      'first',
      'review',
    ]);
    expect(String(steps[0]?.time)).toMatch(/P[SD]T/);
    expect(steps[0]?.description).toBe('2 invites');
    expect(steps[1]?.time).toBe('Not yet');
    expect(steps[3]?.time).toBe('2 devices');
    expect(steps[3]?.description).toBe('1 takeover');
  });

  it('renders a chip label screen readers can read', () => {
    render(<BadgeStateChip state="ready" />);
    expect(screen.getByText(/ready/i)).toBeInTheDocument();
  });
});
