import { readFileSync } from 'node:fs';
import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HELLO_DEADLINE_MS, LOGO_IN_MS } from '../../lib/brand-timing.ts';
import { FADE_MS, IN_MS, OUT_MS, SurfaceLockup } from './surface-lockup.tsx';

// The chunk's arrival and the logo's end are the test's to give, never a clock.
let arrive: (m: unknown) => void = () => {};
let endLogo: () => void = () => {};
const playLogo = vi.fn(() => new Promise<void>((r) => (endLogo = r)));
vi.mock('../use-brand-motion.ts', () => ({
  loadedBrandMotion: () => null,
  loadBrandMotion: () => new Promise((r) => (arrive = r)),
}));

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
  playLogo.mockClear();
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

  it('holds the bar and word while the mark plays, then starts them when it ends', async () => {
    const { container } = render(<SurfaceLockup surface="Console" hello />);
    expect(lockup(container)).toHaveAttribute('data-motion', 'hold');
    expect(container.querySelector('svg.wl-mark')).toHaveAttribute('data-hello', 'true');
    await act(async () => arrive({ playLogo, stopBrandMotion: vi.fn() }));
    expect(playLogo).toHaveBeenCalled();
    expect(lockup(container)).toHaveAttribute('data-motion', 'hold');
    await act(async () => endLogo());
    expect(lockup(container)).toHaveAttribute('data-motion', 'hello');
  });

  it('a chunk that misses the deadline skips the hello and starts the bar and word at once', () => {
    const { container } = render(<SurfaceLockup surface="Console" hello />);
    act(() => vi.advanceTimersByTime(HELLO_DEADLINE_MS));
    expect(lockup(container)).toHaveAttribute('data-motion', 'hello');
    expect(container.querySelector('svg.wl-mark')).not.toHaveAttribute('data-logo-motion');
    expect(playLogo).not.toHaveBeenCalled();
  });

  it('under reduced motion the bar and word start at once', () => {
    reducedMotion(true);
    const { container } = render(<SurfaceLockup surface="Console" hello />);
    expect(lockup(container)).toHaveAttribute('data-motion', 'hello');
  });

  it('on a surface switch, the old word goes back, then the new one comes out', () => {
    const { container, rerender } = render(<SurfaceLockup surface="Console" hello={false} />);
    rerender(<SurfaceLockup surface="Workbench" hello={false} />);
    expect(lockup(container)).toHaveAttribute('data-motion', 'out');
    expect(word(container)).toHaveTextContent('Console');
    act(() => vi.advanceTimersByTime(OUT_MS));
    expect(lockup(container)).toHaveAttribute('data-motion', 'in');
    expect(word(container)).toHaveTextContent('Workbench');
    act(() => vi.advanceTimersByTime(IN_MS));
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

  it('back to the first word mid-way out brings it back in and releases the width', () => {
    const { container, rerender } = render(<SurfaceLockup surface="Console" hello={false} />);
    rerender(<SurfaceLockup surface="Workbench" hello={false} />);
    act(() => vi.advanceTimersByTime(OUT_MS / 2));
    rerender(<SurfaceLockup surface="Console" hello={false} />);
    expect(lockup(container)).toHaveAttribute('data-motion', 'in');
    expect(word(container)).toHaveTextContent('Console');
    act(() => vi.advanceTimersByTime(OUT_MS + IN_MS));
    expect(lockup(container)).not.toHaveAttribute('data-motion');
    expect(lockup(container).style.minWidth).toBe('');
  });

  it('a third surface mid-way out restarts the out phase and lands on the last one', () => {
    const { container, rerender } = render(<SurfaceLockup surface="Console" hello={false} />);
    rerender(<SurfaceLockup surface="Workbench" hello={false} />);
    act(() => vi.advanceTimersByTime(OUT_MS / 2));
    rerender(<SurfaceLockup surface="Developers" hello={false} />);
    act(() => vi.advanceTimersByTime(OUT_MS / 2));
    expect(word(container)).toHaveTextContent('Console');
    act(() => vi.advanceTimersByTime(OUT_MS / 2));
    expect(word(container)).toHaveTextContent('Developers');
    act(() => vi.advanceTimersByTime(IN_MS));
    expect(lockup(container)).not.toHaveAttribute('data-motion');
  });

  it('unmounting mid-switch leaves no timer to update state', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { rerender, unmount } = render(<SurfaceLockup surface="Console" hello={false} />);
    rerender(<SurfaceLockup surface="Workbench" hello={false} />);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    act(() => vi.advanceTimersByTime(OUT_MS + IN_MS));
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it('the first paint arrives once per document: the first lockup, not the next', async () => {
    vi.resetModules();
    const fresh = await import('./surface-lockup.tsx');
    const first = render(<fresh.SurfaceLockup surface="Console" hello={false} />);
    expect(lockup(first.container)).toHaveAttribute('data-motion', 'arrive');
    first.unmount();
    const next = render(<fresh.SurfaceLockup surface="Console" hello={false} />);
    expect(lockup(next.container)).not.toHaveAttribute('data-motion');
  });
});

describe("the Rule's timing", () => {
  const css = readFileSync('src/web/ui/layout/wordmark.css', 'utf8');
  const px = (re: RegExp) => Number(css.match(re)?.[1]);
  it('logo in 1374, switch 671, reduced cross-fade 150', () => {
    expect(LOGO_IN_MS).toBe(1374);
    expect(OUT_MS + IN_MS).toBe(671);
    expect(FADE_MS * 2).toBe(150);
  });
  it('bar 240 at logo end, word +160 over 462, total 1996, reduced fade 120', () => {
    const bar = px(/--wl-lk-grow-ms, (\d+)ms/);
    const arrive = px(/--wl-lk-arrive, (\d+)ms/);
    const wordAt = px(
      /wl-lk-flow var\(--wl-lk-arrive, \d+ms\) var\(--wl-lk-emph\) (\d+)ms backwards/,
    );
    expect(bar).toBe(240);
    expect(arrive).toBe(462);
    expect(wordAt).toBe(160);
    expect(LOGO_IN_MS + wordAt + arrive).toBe(1996);
    expect(px(/wl-lk-fade (\d+)ms linear/)).toBe(120);
  });
});
