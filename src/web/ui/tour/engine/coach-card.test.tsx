import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { TourStep } from '../../../../shared/tours/types.ts';
import { CoachCard, type CoachCardProps } from './coach-card.tsx';

const point: TourStep = { target: 'a', kind: 'point', title: 'Switch scope', body: 'Pick an org.' };
const anchor = { current: { getBoundingClientRect: () => new DOMRect(10, 10, 40, 20) } };

function card(over: Partial<CoachCardProps> = {}) {
  const props: CoachCardProps = {
    step: point,
    n: 2,
    m: 5,
    canBack: true,
    last: false,
    anchor,
    look: null,
    hidden: false,
    onNext: vi.fn(),
    onBack: vi.fn(),
    onSkip: vi.fn(),
    onEnd: vi.fn(),
    ...over,
  };
  render(<CoachCard {...props} />);
  return props;
}

describe('CoachCard', () => {
  it('focuses the heading and shows the place', async () => {
    card();
    const h = screen.getByRole('heading', { name: 'Switch scope' });
    await waitFor(() => expect(document.activeElement).toBe(h));
    expect(screen.getByText('2 of 5')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'End tour' })).toBeTruthy();
  });

  it('moves with the arrow keys and Enter, and ends on Esc', () => {
    const p = card();
    const h = screen.getByRole('heading');
    fireEvent.keyDown(h, { key: 'ArrowRight' });
    fireEvent.keyDown(h, { key: 'ArrowLeft' });
    fireEvent.keyDown(h, { key: 'Enter' });
    fireEvent.keyDown(h, { key: 'Escape' });
    expect(p.onNext).toHaveBeenCalledTimes(2);
    expect(p.onBack).toHaveBeenCalledTimes(1);
    expect(p.onEnd).toHaveBeenCalledTimes(1);
  });

  it('waits on a do step: no Next, Skip step instead, arrows do not advance', () => {
    const p = card({ step: { ...point, kind: 'do' } });
    expect(screen.getByText('Waiting for your click')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
    fireEvent.keyDown(screen.getByRole('heading'), { key: 'ArrowRight' });
    expect(p.onNext).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Skip step' }));
    expect(p.onSkip).toHaveBeenCalledTimes(1);
  });

  it('says Done on the last step and drops the dots past seven', () => {
    card({ n: 9, m: 9, last: true });
    expect(screen.getByRole('button', { name: 'Done' })).toBeTruthy();
    expect(document.querySelector('.wl-tour-dot')).toBeNull();
  });
});
