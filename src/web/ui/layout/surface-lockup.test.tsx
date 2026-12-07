import { readFileSync } from 'node:fs';
import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HELLO_DEADLINE_MS, LOGO_IN_MS } from '../../lib/brand-timing.ts';
import {
  BARE_FADE_MS,
  FADE_MS,
  FROM_BARE_MS,
  IN_MS,
  OUT_MS,
  SurfaceLockup,
  TO_BARE_MS,
} from './surface-lockup.tsx';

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

  it('mono and stack are marks on the lockup; stack groups the bar and word on a third line', () => {
    const { container } = render(<SurfaceLockup surface="Scanner" hello={false} mono stack />);
    expect(lockup(container)).toHaveAttribute('data-mono', 'true');
    expect(lockup(container)).toHaveAttribute('data-stack', 'true');
    expect(container.querySelector('.wl-lk-tag > .wl-lk-bar')).not.toBeNull();
    expect(container.querySelector('.wl-lk-tag > .wl-lk-word')).not.toBeNull();
    expect(container.querySelector('.wl-mark')).not.toHaveClass('text-accent-fg');
  });

  it("stack='start' is the header form", () => {
    const { container } = render(<SurfaceLockup surface="Scanner" hello={false} stack="start" />);
    expect(lockup(container)).toHaveAttribute('data-stack', 'start');
  });

  it('a bare lockup has no bar or word', () => {
    const { container } = render(<SurfaceLockup hello={false} />);
    expect(container.querySelector('.wl-lk-bar')).toBeNull();
    expect(container.textContent).toBe('PassBook');
  });

  it('to bare: the bar and word stay for 360 ms, then are gone', () => {
    const { container, rerender } = render(<SurfaceLockup surface="Console" hello={false} />);
    rerender(<SurfaceLockup hello={false} />);
    expect(lockup(container)).toHaveAttribute('data-motion', 'tobare');
    act(() => vi.advanceTimersByTime(TO_BARE_MS - 1));
    expect(word(container)).toHaveTextContent('Console');
    act(() => vi.advanceTimersByTime(1));
    expect(container.querySelector('.wl-lk-bar')).toBeNull();
    expect(lockup(container)).not.toHaveAttribute('data-motion');
    expect(lockup(container).style.minWidth).toBe('');
  });

  it('from bare: the word arrives at once and the motion settles after 591 ms', () => {
    const { container, rerender } = render(<SurfaceLockup hello={false} />);
    rerender(<SurfaceLockup surface="Console" hello={false} />);
    expect(lockup(container)).toHaveAttribute('data-motion', 'frombare');
    expect(word(container)).toHaveTextContent('Console');
    act(() => vi.advanceTimersByTime(FROM_BARE_MS));
    expect(lockup(container)).not.toHaveAttribute('data-motion');
  });

  it('under reduced motion both bare transitions are a 150 ms cross-fade', () => {
    reducedMotion(true);
    const { container, rerender } = render(<SurfaceLockup surface="Console" hello={false} />);
    rerender(<SurfaceLockup hello={false} />);
    expect(lockup(container).style.getPropertyValue('--wl-lk-bare')).toBe(`${BARE_FADE_MS}ms`);
    act(() => vi.advanceTimersByTime(BARE_FADE_MS));
    expect(container.querySelector('.wl-lk-bar')).toBeNull();
    rerender(<SurfaceLockup surface="Console" hello={false} />);
    act(() => vi.advanceTimersByTime(BARE_FADE_MS));
    expect(lockup(container)).not.toHaveAttribute('data-motion');
  });

  it('going back to the shown word mid-way to bare brings it back in', () => {
    const { container, rerender } = render(<SurfaceLockup surface="Console" hello={false} />);
    rerender(<SurfaceLockup hello={false} />);
    act(() => vi.advanceTimersByTime(TO_BARE_MS / 2));
    rerender(<SurfaceLockup surface="Console" hello={false} />);
    expect(lockup(container)).toHaveAttribute('data-motion', 'in');
    act(() => vi.advanceTimersByTime(IN_MS));
    expect(word(container)).toHaveTextContent('Console');
    expect(lockup(container)).not.toHaveAttribute('data-motion');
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
