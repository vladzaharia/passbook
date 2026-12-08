import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RawRead } from '../../input/types.ts';
import { SCAN_TIMING } from '../../timing.ts';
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
  refused = false,
}: {
  controller: { read: (code: string, method: KioskInputMethod) => void };
  active?: boolean;
  refused?: boolean;
}) {
  useKioskInput(controller, { current: null }, active, () => undefined, refused);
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

  it('a pass held up for ten seconds sends one request, so a both-way door never checks it straight out', () => {
    render(<Probe controller={{ read }} />);
    for (let t = 0; t < 10_000; t += 1500) {
      cam.emit?.({ method: 'camera', code: 'PASS-1' });
      vi.advanceTimersByTime(1500);
    }
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('counts the code again once it has been out of sight for the window', () => {
    render(<Probe controller={{ read }} />);
    cam.emit?.({ method: 'camera', code: 'PASS-1' });
    vi.advanceTimersByTime(5001);
    cam.emit?.({ method: 'camera', code: 'PASS-1' });
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('never swallows a different code', () => {
    render(<Probe controller={{ read }} />);
    cam.emit?.({ method: 'camera', code: 'PASS-1' });
    vi.advanceTimersByTime(1000);
    cam.emit?.({ method: 'camera', code: 'PASS-2' });
    expect(read).toHaveBeenCalledTimes(2);
    expect(read).toHaveBeenLastCalledWith('PASS-2', 'camera');
  });

  it('a refused code stays ignored for a fixed window from the refusal, then is read again', () => {
    const view = render(<Probe controller={{ read }} />);
    cam.emit?.({ method: 'camera', code: 'PASS-1' });
    view.rerender(<Probe controller={{ read }} refused />);
    const window = SCAN_TIMING.SAME_CODE_REFUSED_IGNORE;
    for (let t = 1000; t < window; t += 1000) {
      vi.advanceTimersByTime(1000);
      cam.emit?.({ method: 'camera', code: 'PASS-1' });
    }
    expect(read).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1001);
    cam.emit?.({ method: 'camera', code: 'PASS-1' });
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('a refusal ignores the code in flight, not the one sighted last', () => {
    const view = render(<Probe controller={{ read }} />);
    cam.emit?.({ method: 'camera', code: 'PASS-1' });
    cam.emit?.({ method: 'camera', code: 'PASS-2' });
    // PASS-1 held in view again while PASS-2 is the request in flight.
    cam.emit?.({ method: 'camera', code: 'PASS-1' });
    expect(read).toHaveBeenCalledTimes(2);
    view.rerender(<Probe controller={{ read }} refused />);
    const window = SCAN_TIMING.SAME_CODE_REFUSED_IGNORE;
    vi.advanceTimersByTime(window - 1000);
    cam.emit?.({ method: 'camera', code: 'PASS-2' });
    expect(read).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(1001);
    cam.emit?.({ method: 'camera', code: 'PASS-2' });
    expect(read).toHaveBeenCalledTimes(3);
  });

  it('holds the wake lock with input off, and releases it on unmount', async () => {
    const release = vi.fn();
    const request = vi.fn(async () => ({ released: false, release }));
    vi.stubGlobal('navigator', { ...navigator, wakeLock: { request } });
    const view = render(<Probe controller={{ read }} active={false} />);
    await vi.advanceTimersByTimeAsync(0);
    expect(request).toHaveBeenCalledTimes(1);
    expect(release).not.toHaveBeenCalled();
    view.unmount();
    expect(release).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
