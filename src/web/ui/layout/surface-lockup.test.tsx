import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SurfaceLockup } from './surface-lockup.tsx';

function reducedMotion(reduce: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: reduce && query.includes('reduce'),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
}

const lockup = (c: HTMLElement) => c.querySelector('.wl-lk') as HTMLElement;
const word = (c: HTMLElement) => c.querySelector('.wl-lk-word') as HTMLElement;

beforeEach(() => {
  vi.useFakeTimers();
  reducedMotion(false);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('SurfaceLockup', () => {
  it('shows the surface word, hidden from assistive tech (the link carries the name)', () => {
    const { container } = render(<SurfaceLockup surface="Workbench" hello={false} />);
    expect(word(container)).toHaveTextContent('Workbench');
    expect(word(container)).toHaveAttribute('aria-hidden', 'true');
  });

  it('says hello after the mark: the word waits for the mark entrance', () => {
    const { container } = render(<SurfaceLockup surface="Console" hello />);
    expect(lockup(container)).toHaveAttribute('data-motion', 'hello');
    expect(lockup(container).style.getPropertyValue('--wl-lk-wait')).toBe('840ms');
    expect(container.querySelector('svg.wl-mark')).toHaveAttribute('data-hello', 'true');
  });

  it('on a surface switch, the old word goes back, then the new one comes out', () => {
    const { container, rerender } = render(<SurfaceLockup surface="Console" hello={false} />);
    rerender(<SurfaceLockup surface="Workbench" hello={false} />);
    expect(lockup(container)).toHaveAttribute('data-motion', 'out');
    expect(word(container)).toHaveTextContent('Console');
    act(() => vi.advanceTimersByTime(240));
    expect(lockup(container)).toHaveAttribute('data-motion', 'in');
    expect(word(container)).toHaveTextContent('Workbench');
    act(() => vi.advanceTimersByTime(431));
    expect(lockup(container)).not.toHaveAttribute('data-motion');
  });

  it('with reduced motion, the switch is a short cross-fade', () => {
    reducedMotion(true);
    const { container, rerender } = render(<SurfaceLockup surface="Console" hello={false} />);
    rerender(<SurfaceLockup surface="Developers" hello={false} />);
    expect(lockup(container).style.getPropertyValue('--wl-lk-out')).toBe('75ms');
    act(() => vi.advanceTimersByTime(75));
    expect(word(container)).toHaveTextContent('Developers');
    act(() => vi.advanceTimersByTime(75));
    expect(lockup(container)).not.toHaveAttribute('data-motion');
  });
});
