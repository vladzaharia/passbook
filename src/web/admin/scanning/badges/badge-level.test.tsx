import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { BadgePolicy } from '@/shared/contracts/scan-badges.ts';
import { person } from '../staff-test-fixtures.ts';
import { BADGE_ADMIN_COPY as C } from './badge-copy.ts';
import { onboarding, staffBadge } from './badge-fixtures.ts';
import { staffLevel } from './badge-level-column.tsx';
import { BadgeSummary } from './badge-summary.tsx';

const policy = (enabled: boolean): BadgePolicy => ({
  enabled,
  levels: { signIn: 'medium', approve: 'high', access: 'low' },
  overrideFactor: 'any',
  overrideBudgetPerHour: 20,
});
const NOW = 1_800_000_000_000;
const ready = person({ badgeState: 'ready', badgePinSet: true });

describe('staff level', () => {
  it('is High for a ready badge with a PIN, else the staff PIN level', () => {
    expect(staffLevel(ready, policy(true))).toBe('high');
    expect(staffLevel(person(), policy(true))).toBe('medium');
    expect(staffLevel(person(), policy(false))).toBe('high');
  });

  it('summarises the pass, its tags, the badge PIN and the level', () => {
    const badge = staffBadge({
      onboarding: onboarding({ pinSetAt: 1_800_000_100_000 }),
      tags: [{ id: 't1', tier: 'secure', boundAt: 1, boundBy: { kind: 'user', id: 'u1' } }],
    });
    render(
      <BadgeSummary
        badge={badge}
        org="Henry's"
        staff={ready}
        policy={policy(true)}
        now={NOW}
        zone="America/Los_Angeles"
      />,
    );
    expect(screen.getByText('Crew badge')).toBeInTheDocument();
    expect(screen.getByTestId('cred-pin')).toBeInTheDocument();
    expect(
      screen.getByRole('img', { name: 'Signs in at High. Approve needs High.' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('list', { name: C.setupSteps }).children).toHaveLength(5);
    expect(screen.getAllByRole('img', { name: 'Sign-in level: High' })[0]).toHaveAttribute(
      'data-level',
      'high',
    );
  });

  it('shows the factor chip and the overrides this hour, amber above 75%', () => {
    const { rerender } = render(
      <BadgeSummary
        badge={staffBadge({ factor: 'rolling' })}
        org="Henry's"
        staff={{ ...person(), overridesThisHour: 5 }}
        policy={policy(true)}
        now={NOW}
        zone="America/Los_Angeles"
      />,
    );
    expect(screen.getByTestId('cred-rolling')).toBeInTheDocument();
    const meter = screen.getByRole('meter');
    expect(meter).toHaveAttribute('aria-valuenow', '5');
    expect(meter).toHaveAttribute('data-tone', 'ok');
    rerender(
      <BadgeSummary
        badge={staffBadge({ factor: 'static' })}
        org="Henry's"
        staff={{ ...person(), overridesThisHour: policy(true).overrideBudgetPerHour }}
        policy={policy(true)}
        now={NOW}
        zone="America/Los_Angeles"
      />,
    );
    expect(screen.getByTestId('cred-static')).toBeInTheDocument();
    expect(screen.getByRole('meter')).toHaveAttribute('data-tone', 'full');
  });

  it('shows no PIN chip when no badge PIN is set and hides the level without a policy', () => {
    render(
      <BadgeSummary
        badge={staffBadge()}
        org="Henry's"
        staff={person()}
        policy={undefined}
        now={NOW}
        zone="America/Los_Angeles"
      />,
    );
    expect(screen.queryByTestId('cred-pin')).not.toBeInTheDocument();
    expect(screen.queryByRole('img', { name: /Sign-in level/ })).not.toBeInTheDocument();
  });
});
