import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ScanSession } from '../../shared/contracts/scan-session.ts';
import { useLoopFlags } from './loop-flags.ts';
import { initialState } from './machine/initial-state.ts';
import type { ScanRuntime } from './platform/runtime.ts';

const auto = {
  workspace: {
    device: { surface: 'auto', effectiveSurface: 'phone', allowedSurfaces: ['phone', 'operator'] },
  },
} as unknown as ScanSession;

/** A window of this size: the queries the loop asks resolve against it. */
function windowOf(width: number, height: number) {
  vi.stubGlobal('matchMedia', (query: string) => {
    const min = (name: string) => Number(new RegExp(`min-${name}: (\\d+)px`).exec(query)?.[1] ?? 0);
    const max = Number(/max-width: ([\d.]+)px/.exec(query)?.[1] ?? Number.POSITIVE_INFINITY);
    const matches =
      !query.includes('viewport-segments') &&
      width >= min('width') &&
      height >= min('height') &&
      width <= max;
    return {
      matches,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
  });
}

function flagsAt(width: number, height: number, session = auto) {
  windowOf(width, height);
  const runtime = { startOperator: vi.fn(), unlockAudio: vi.fn(), turnCamera: vi.fn() };
  const phone = width < 640;
  const { result } = renderHook(() =>
    useLoopFlags(runtime as unknown as ScanRuntime, session, initialState(0), phone),
  );
  return { flags: result.current, runtime };
}

afterEach(() => vi.unstubAllGlobals());

describe('useLoopFlags handheld', () => {
  it.each([
    [390, 844],
    [639, 900],
    [844, 390],
  ])('keeps the handheld behaviour at %i x %i', (width, height) => {
    const { flags } = flagsAt(width, height);
    expect(flags.operatorPane).toBe(false);
    expect(flags.handheld).toBe(true);
  });

  it.each([
    [640, 480],
    [800, 600],
    [1180, 820],
  ])('is the Console, not the handheld, at %i x %i', (width, height) => {
    const { flags } = flagsAt(width, height);
    expect(flags.operator).toBe(true);
    expect(flags.handheld).toBe(false);
  });
});
