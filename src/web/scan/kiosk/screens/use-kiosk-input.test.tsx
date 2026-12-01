import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RawRead } from '../../input/types.ts';
import type { KioskInputMethod } from '../types.ts';
import { useKioskInput } from './use-kiosk-input.ts';

const cam = vi.hoisted(() => ({
  emit: null as null | ((r: RawRead) => void),
  options: null as unknown,
  start: vi.fn(),
  stop: vi.fn(),
}));
vi.mock('../../camera/controller.ts', () => ({
  createCamera: (_v: unknown, _f: unknown, emit: (r: RawRead) => void, _s: unknown, o: unknown) => {
    cam.emit = emit;
    cam.options = o;
    return { start: cam.start, stop: cam.stop };
  },
}));

function Probe({
  controller,
  active = true,
}: {
  controller: { read: (code: string, method: KioskInputMethod) => void };
  active?: boolean;
}) {
  useKioskInput(controller, { current: null }, active, () => undefined);
  return null;
}
const read = vi.fn();
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  vi.clearAllMocks();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('kiosk input', () => {
  it('starts the front camera', () => {
    render(<Probe controller={{ read }} />);
    expect(cam.start).toHaveBeenCalled();
    expect(cam.options).toEqual({ facing: 'user' });
  });

  it('a pass held up again for 5 s sends no second request, so a both-way door never checks it straight out', () => {
    render(<Probe controller={{ read }} />);
    const scan = (code: string) => cam.emit?.({ method: 'camera', code });
    scan('PASS-1');
    vi.advanceTimersByTime(2000);
    scan('PASS-1');
    expect(read).toHaveBeenCalledTimes(1);
    scan('PASS-2');
    expect(read).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(5000);
    scan('PASS-1');
    expect(read).toHaveBeenCalledTimes(3);
    expect(read).toHaveBeenLastCalledWith('PASS-1', 'camera');
  });
});
