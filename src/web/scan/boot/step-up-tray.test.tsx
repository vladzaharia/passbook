import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SCAN_BADGE_COPY as COPY } from '../../../shared/copy/scan-badges.ts';
import { StepUpPill } from '../ui/step-up-pill.tsx';
import { StepUpTray } from './step-up-tray.tsx';
import type { BadgeStepUp } from './use-badge-step-up.ts';

const stepUp = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('../../lib/step-up.ts', () => ({ requestStepUp: stepUp.request }));

function s(view: BadgeStepUp['view']): BadgeStepUp {
  return {
    view,
    checking: false,
    line: null,
    shake: 0,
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

  it('the top level goes to Polaris ID', () => {
    const state = s('pin');
    render(<StepUpTray s={state} needs="top" />);
    fireEvent.click(screen.getByRole('button', { name: COPY.stepUp }));
    expect(state.close).toHaveBeenCalled();
    expect(stepUp.request).toHaveBeenCalledOnce();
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
