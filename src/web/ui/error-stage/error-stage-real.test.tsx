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
  it('leaves one root and one loop after the double mount, and nothing after unmount', async () => {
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
    expect(document.querySelectorAll('.es')).toHaveLength(0);
    expect(pending.size).toBe(0);
  });
});
