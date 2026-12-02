import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { InsidePlace } from '../../inside/inside-types.ts';
import type { useInside } from '../../inside/use-inside.ts';
import { InsideView } from './inside-view.tsx';

const PLACES: InsidePlace[] = [
  { place: 'gym', name: 'Gym floor', inNow: 3, capacity: 10, rev: 1 },
  { place: 'pool', name: 'Pool', inNow: 24, capacity: 24, rev: 1 },
];

function setup(counts?: boolean) {
  const setPlace = vi.fn();
  const inside = {
    state: {
      loading: false,
      error: false,
      q: '',
      place: null,
      rows: [],
      total: 27,
      next: null,
      places: PLACES,
      asOf: 0,
    },
    setPlace,
    markOut: vi.fn(),
    more: vi.fn(),
  } as unknown as ReturnType<typeof useInside>;
  render(
    <InsideView
      inside={inside}
      online
      now={0}
      selectedPassId={null}
      onOpen={() => undefined}
      {...(counts === undefined ? {} : { counts })}
    />,
  );
  return { setPlace };
}

describe('InsideView zone chips', () => {
  it('carry each place count when the floor column is hidden, a full one marked', () => {
    setup(true);
    const [gym, pool] = screen.getAllByTestId('op-zone');
    expect(gym).toHaveTextContent('Gym floor3/10');
    expect(gym).not.toHaveAttribute('data-full');
    expect(pool).toHaveTextContent('Pool24/24Full');
    expect(pool).toHaveAttribute('data-full');
    expect(screen.getByRole('group')).toHaveAttribute('data-counts');
    expect(screen.getByRole('button', { name: 'Gym floor, 3 of 10' })).toBe(gym);
    expect(screen.getByRole('button', { name: 'Pool, 24 of 24, full' })).toBe(pool);
  });

  it('keep the plain names beside the floor column', () => {
    setup();
    const [gym, pool] = screen.getAllByTestId('op-zone');
    expect(gym).toHaveTextContent(/^Gym floor$/);
    expect(pool).toHaveTextContent(/^Pool$/);
    expect(pool).not.toHaveAttribute('data-full');
    expect(screen.getByRole('group')).not.toHaveAttribute('data-counts');
  });

  it('filter by the place tapped', () => {
    const { setPlace } = setup(true);
    fireEvent.click(screen.getAllByTestId('op-zone')[1] as HTMLElement);
    expect(setPlace).toHaveBeenCalledWith('pool');
  });
});
