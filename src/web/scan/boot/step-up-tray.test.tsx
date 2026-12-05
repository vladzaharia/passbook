import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SCAN_BADGE_COPY as COPY } from '../../../shared/copy/scan-badges.ts';
import { StepUpPill } from '../ui/step-up-pill.tsx';
import { StepUpTray } from './step-up-tray.tsx';
import type { BadgeStepUp } from './use-badge-step-up.ts';

function s(view: BadgeStepUp['view']): BadgeStepUp {
  return {
    view,
    checking: false,
    line: null,
    shake: 0,
    armed: true,
    open: vi.fn(),
    close: vi.fn(),
    submitPin: vi.fn(),
  };
}

describe('StepUpTray', () => {
  it('asks for the badge PIN over a secret keypad', () => {
    render(<StepUpTray s={s('pin')} needs="high" />);
    const tray = screen.getByTestId('scan-step-up-pin');
    expect(tray).toHaveTextContent('Needs High. Enter your badge PIN.');
    expect(tray.querySelector('[data-secret-input]')).not.toBeNull();
  });

  it('without a badge, listens for it first', () => {
    render(<StepUpTray s={s('listen')} needs="high" />);
    expect(screen.getByTestId('scan-step-up-listen')).toHaveTextContent(COPY.showBadge);
  });

  it('the top level is the plain refusal line with Cancel only', () => {
    const state = s('pin');
    render(<StepUpTray s={state} needs="top" />);
    expect(screen.getByTestId('scan-step-up-top')).toHaveTextContent(COPY.needsTop);
    expect(screen.queryByRole('button', { name: COPY.stepUp })).toBeNull();
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });
});

describe('StepUpPill', () => {
  it('shows a held step-up level and nothing without one', () => {
    const staff = {
      id: 's1',
      name: 'Maya Reyes',
      role: 'manager' as const,
      assurance: {
        level: 'medium' as const,
        via: { factor: 'rolling' as const, pin: 'personal' as const },
        stepLevel: 'high' as const,
      },
    };
    const { rerender } = render(<StepUpPill staff={staff} />);
    expect(screen.getByTestId('scan-step-up-pill')).toHaveTextContent('High');
    rerender(
      <StepUpPill staff={{ ...staff, assurance: { ...staff.assurance, stepLevel: undefined } }} />,
    );
    expect(screen.queryByTestId('scan-step-up-pill')).toBeNull();
  });
});
