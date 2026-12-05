import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { BadgePolicy } from '@/shared/contracts/scan-badges.ts';
import { person } from '../staff-test-fixtures.ts';
import { BADGE_ADMIN_COPY as C } from './badge-copy.ts';
import { onboarding, staffBadge } from './badge-fixtures.ts';
import { staffLevel, withLevelColumn } from './badge-level-column.tsx';
import { BadgeSummary } from './badge-summary.tsx';

const policy = (enabled: boolean): BadgePolicy => ({
  enabled,
  levels: { signIn: 'medium', approve: 'high', access: 'low' },
  overrideFactor: 'any',
  overrideBudgetPerHour: 20,
});
const ready = person({ badgeState: 'ready', badgePinSet: true });

describe('staff level', () => {
  it('is High for a ready badge with a PIN, else the staff PIN level', () => {
    expect(staffLevel(ready, policy(true))).toBe('high');
    expect(staffLevel(person(), policy(true))).toBe('medium');
    expect(staffLevel(person(), policy(false))).toBe('high');
  });

  it('adds the Level column after the badge column, and nothing without a policy', () => {
    const cols = [{ id: 'name' }, { id: 'badge' }, { id: 'today' }] as unknown as Parameters<
      typeof withLevelColumn
    >[0];
    expect(withLevelColumn(cols, undefined)).toBe(cols);
    expect(withLevelColumn(cols, policy(true)).map((c) => c.id)).toEqual([
      'name',
      'badge',
      'level',
      'overrides',
      'today',
    ]);
  });

  it('summarises the pass, its tags, the badge PIN and the level', () => {
    const badge = staffBadge({
      onboarding: onboarding({ pinSetAt: 1_800_000_100_000 }),
      tags: [{ id: 't1', tier: 'secure', boundAt: 1, boundBy: { kind: 'user', id: 'u1' } }],
    });
    render(<BadgeSummary badge={badge} staff={ready} policy={policy(true)} />);
    expect(screen.getByText('Crew badge')).toBeInTheDocument();
    expect(screen.getByTestId('cred-secure-nfc')).toBeInTheDocument();
    expect(screen.getByText(C.pinSet)).toBeInTheDocument();
    expect(screen.getByTestId('level-meter')).toHaveAttribute('data-level', 'high');
  });

  it('shows the factor chip and the overrides this hour, amber above 75%', () => {
    const { rerender } = render(
      <BadgeSummary
        badge={staffBadge({ factor: 'rolling' })}
        staff={{ ...person(), overridesThisHour: 5 }}
        policy={policy(true)}
      />,
    );
    expect(screen.getByTestId('cred-rolling')).toBeInTheDocument();
    expect(screen.getByText(`5 / ${policy(true).overrideBudgetPerHour}`)).toBeInTheDocument();
    expect(screen.getByTestId('overrides-meter').querySelector('[data-high]')).toBeNull();
    const bar = screen.getByRole('progressbar', { name: C.overridesLabel });
    expect(bar).toHaveAttribute(
      'aria-valuetext',
      C.overridesText(5, policy(true).overrideBudgetPerHour),
    );
    rerender(
      <BadgeSummary
        badge={staffBadge({ factor: 'static' })}
        staff={{ ...person(), overridesThisHour: policy(true).overrideBudgetPerHour }}
        policy={policy(true)}
      />,
    );
    expect(screen.getByTestId('cred-static')).toBeInTheDocument();
    expect(screen.getByTestId('overrides-meter').querySelector('[data-high]')).not.toBeNull();
  });

  it('says when no badge PIN is set and hides the level without a policy', () => {
    render(<BadgeSummary badge={staffBadge()} staff={person()} policy={undefined} />);
    expect(screen.getByText(C.noPin)).toBeInTheDocument();
    expect(screen.queryByTestId('level-meter')).not.toBeInTheDocument();
  });
});
