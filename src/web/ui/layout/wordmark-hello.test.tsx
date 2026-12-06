import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HELLO_DEADLINE_MS } from '../../lib/brand-timing.ts';

// The chunk's arrival is the test's to give, never a clock.
let arrive: (m: unknown) => void = () => {};
const stop = vi.fn();
const playLogo = vi.fn((_svg: unknown, _kind: string, o?: { onStart?: () => void }) => {
  o?.onStart?.();
  return Promise.resolve();
});
const chunk = { playLogo, stopBrandMotion: stop };
vi.mock('../use-brand-motion.ts', () => ({
  loadedBrandMotion: () => null,
  loadBrandMotion: () => new Promise((r) => (arrive = r)),
}));
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, ...p }: { children: React.ReactNode }) => <a {...p}>{children}</a>,
}));

let reduceListeners: Array<() => void> = [];
function media(reduce: boolean) {
  reduceListeners = [];
  const mq = {
    matches: reduce,
    media: '(prefers-reduced-motion: reduce)',
    addEventListener: (_: string, fn: () => void) => reduceListeners.push(fn),
    removeEventListener: vi.fn(),
  };
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => mq),
  );
  return mq;
}

const mark = (c: HTMLElement) => c.querySelector('svg.wl-mark') as SVGSVGElement;

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  playLogo.mockClear();
  stop.mockClear();
  sessionStorage.clear();
  media(false);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the logo hello', () => {
  it('waits hidden for the chunk, then plays from empty', async () => {
    const { Wordmark } = await import('./wordmark.tsx');
    const { container } = render(<Wordmark />);
    expect(mark(container)).toHaveAttribute('data-hello', 'true');
    expect(mark(container)).toHaveAttribute('data-logo-motion', 'wait');
    expect(playLogo).not.toHaveBeenCalled();
    await act(async () => arrive(chunk));
    expect(playLogo).toHaveBeenCalledTimes(1);
    expect(playLogo.mock.calls[0]?.[1]).toBe('in');
    expect(mark(container)).not.toHaveAttribute('data-logo-motion');
  });

  it('a chunk past the deadline shows the rest pose at once and never plays late', async () => {
    const { Wordmark } = await import('./wordmark.tsx');
    const { container } = render(<Wordmark />);
    act(() => vi.advanceTimersByTime(HELLO_DEADLINE_MS));
    expect(mark(container)).not.toHaveAttribute('data-logo-motion');
    await act(async () => arrive(chunk));
    expect(playLogo).not.toHaveBeenCalled();
  });

  it('a chunk that fails to load shows the rest pose', async () => {
    const { Wordmark } = await import('./wordmark.tsx');
    const { container } = render(<Wordmark />);
    await act(async () => arrive(null));
    expect(mark(container)).not.toHaveAttribute('data-logo-motion');
    expect(playLogo).not.toHaveBeenCalled();
  });

  it('plays once per page load, not on a later mount', async () => {
    const { Wordmark } = await import('./wordmark.tsx');
    const first = render(<Wordmark />);
    await act(async () => arrive(chunk));
    first.unmount();
    const second = render(<Wordmark />);
    expect(mark(second.container)).not.toHaveAttribute('data-hello');
    expect(playLogo).toHaveBeenCalledTimes(1);
  });

  it('never plays on a surface that opts out', async () => {
    const { Wordmark } = await import('./wordmark.tsx');
    const { container } = render(<Wordmark hello={false} />);
    expect(mark(container)).not.toHaveAttribute('data-logo-motion');
    expect(playLogo).not.toHaveBeenCalled();
  });

  it('plays on the surface lockup mark', async () => {
    const { Wordmark } = await import('./wordmark.tsx');
    render(<Wordmark surface="Console" />);
    await act(async () => arrive(chunk));
    expect(playLogo).toHaveBeenCalledTimes(1);
  });

  it('shows the rest pose under reduced motion: never hidden, no chunk call', async () => {
    media(true);
    const { Wordmark } = await import('./wordmark.tsx');
    const { container } = render(<Wordmark />);
    expect(mark(container)).not.toHaveAttribute('data-logo-motion');
    expect(playLogo).not.toHaveBeenCalled();
  });

  it('turning reduced motion on mid-hello stops it and shows the rest pose', async () => {
    const mq = media(false);
    const { Wordmark } = await import('./wordmark.tsx');
    const { container } = render(<Wordmark />);
    await act(async () => arrive(chunk));
    mq.matches = true;
    act(() => {
      for (const fn of reduceListeners) fn();
    });
    expect(stop).toHaveBeenCalledWith(mark(container));
    expect(mark(container)).not.toHaveAttribute('data-logo-motion');
  });
});
