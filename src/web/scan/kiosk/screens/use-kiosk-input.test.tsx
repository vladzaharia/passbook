import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RawRead } from '../../input/types.ts';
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
  controller: { read: (code: string, method: string) => void };
  active?: boolean;
}) {
  useKioskInput(controller as never, { current: null }, active, () => undefined);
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
});
