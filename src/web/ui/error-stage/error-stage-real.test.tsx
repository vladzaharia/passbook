import { act, render, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorStage } from './error-stage.tsx';

// The real component, loader, rig and scene; only the clock and the canvas are virtual.
let time = 0;
let next = 1;
const pending = new Map<number, (now: number) => void>();
const context2d = new Proxy({}, { get: () => () => ({ addColorStop() {} }), set: () => true });

function advance(frames: number) {
  for (let i = 0; i < frames; i++) {
    time += 16;
    const due = [...pending.values()];
    pending.clear();
    for (const fn of due) fn(time);
  }
}

beforeEach(() => {
  time = 0;
  next = 1;
  pending.clear();
  document.documentElement.dataset.theme = 'dark';
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal('requestAnimationFrame', (fn: (now: number) => void) => {
    pending.set(next, fn);
    return next++;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => void pending.delete(id));
  vi.spyOn(performance, 'now').mockImplementation(() => time);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context2d as never);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.documentElement.removeAttribute('data-theme');
});

describe('ErrorStage with the real loader under StrictMode', () => {
  it('leaves one root and one loop after the double mount, and nothing once the tuck is over', async () => {
    const { container, unmount } = render(
      <StrictMode>
        <ErrorStage slug="not-found" />
      </StrictMode>,
    );
    await act(async () => {
      advance(2);
    });
    await waitFor(() => expect(container.querySelectorAll('.es')).toHaveLength(1));
    expect(pending.size).toBe(1);
    act(() => advance(30));
    expect(container.querySelectorAll('.es')).toHaveLength(1);
    expect(pending.size).toBe(1);
    unmount();
    act(() => advance(24));
    expect(document.querySelectorAll('.es')).toHaveLength(0);
    expect(pending.size).toBe(0);
  });

  it('inflates the Buddy in and tucks the stage out on unmount, with nothing left behind', async () => {
    const { container, unmount } = render(<ErrorStage slug="not-found" />);
    await act(async () => {
      advance(2);
    });
    await waitFor(() => expect(container.querySelectorAll('.es')).toHaveLength(1));
    // The Buddy's first pop-up starts flat and fills out; once Inflate is over it is at rest height.
    const heights: number[] = [];
    for (let i = 0; i < 120; i++) {
      act(() => advance(1));
      const body = container.querySelector<SVGElement>('.es-b [data-bd]');
      const m = /scale\(([\d.]+) ([\d.]+)\)/.exec(body?.getAttribute('transform') ?? '');
      if (m) heights.push(Number(m[2]));
    }
    expect(Math.min(...heights)).toBeLessThan(0.5);
    unmount();
    const ghost = document.body.querySelector('.ec-stage-leaving');
    expect(ghost?.querySelectorAll('.es')).toHaveLength(1);
    act(() => advance(24));
    expect(document.body.querySelector('.ec-stage-leaving')).toBeNull();
    expect(document.querySelectorAll('.es')).toHaveLength(0);
    expect(pending.size).toBe(0);
  });

  it('removes the overlay by timer when frames stop, as in a hidden tab', async () => {
    const { container, unmount } = render(<ErrorStage slug="not-found" />);
    await act(async () => {
      advance(2);
    });
    await waitFor(() => expect(container.querySelectorAll('.es')).toHaveLength(1));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      unmount();
      expect(document.body.querySelector('.ec-stage-leaving')).not.toBeNull();
      act(() => vi.advanceTimersByTime(400));
      expect(document.body.querySelector('.ec-stage-leaving')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('two quick navigations leave two independent tucks that each clear', async () => {
    for (let n = 0; n < 2; n++) {
      const { container, unmount } = render(<ErrorStage slug="not-found" />);
      await act(async () => {
        advance(2);
      });
      await waitFor(() => expect(container.querySelectorAll('.es')).toHaveLength(1));
      act(() => advance(5));
      unmount();
      act(() => advance(2));
    }
    expect(document.body.querySelectorAll('.ec-stage-leaving')).toHaveLength(2);
    act(() => advance(24));
    expect(document.body.querySelector('.ec-stage-leaving')).toBeNull();
    expect(document.querySelectorAll('.es')).toHaveLength(0);
    expect(pending.size).toBe(0);
  });

  it('the Tuck squashes the body and folds the passes while it fades', async () => {
    const { container, unmount } = render(<ErrorStage slug="offline" />);
    await act(async () => {
      advance(2);
    });
    await waitFor(() => expect(container.querySelectorAll('.es')).toHaveLength(1));
    act(() => advance(180));
    const root = container.querySelector<HTMLElement>('.es');
    const scaleY = () =>
      Number(
        /scale\(([\d.]+) ([\d.]+)\)/.exec(
          document.querySelector('.es-b [data-bd]')?.getAttribute('transform') ?? '',
        )?.[2],
      );
    const rest = scaleY();
    unmount();
    act(() => advance(15));
    expect(scaleY()).toBeLessThan(rest * 0.7);
    expect(Number(root?.style.opacity)).toBeLessThan(0.5);
  });
});
