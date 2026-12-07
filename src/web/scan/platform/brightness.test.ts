import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBrightness } from './brightness.ts';
import type { ShellResult } from './native-shell.ts';
import { createScreenDim } from './screen-dim.ts';

afterEach(() => {
  document.body.replaceChildren();
});

const flush = () => new Promise((r) => setTimeout(r, 0));

function setup(opts: { listed?: boolean; reply?: ShellResult; type?: unknown } = {}) {
  const { listed = true, reply = { ok: true } as ShellResult } = opts;
  const type = 'type' in opts ? opts.type : 'customer';
  const calls: Array<[number | null, number]> = [];
  let answer = reply;
  const shell = {
    has: (f: string) => listed && f === 'brightness',
    brightness: vi.fn((level: number | null, rampMs = 0) => {
      calls.push([level, rampMs]);
      return Promise.resolve(answer);
    }),
  };
  const lock = { requestQuiet: vi.fn(), release: vi.fn() };
  const dim = createScreenDim(document, () => false);
  const b = createBrightness(shell, { deviceType: type, dim, wakeLock: lock });
  const layer = () => document.querySelector<HTMLElement>('[data-screen-dim]');
  return { b, shell, calls, lock, layer, reply: (r: ShellResult) => (answer = r) };
}

describe('createBrightness', () => {
  it('sends the op only on a change of level', async () => {
    const { b, calls } = setup();
    b.set({ level: 0.5, rampMs: 600 });
    b.set({ level: 0.5, rampMs: 1200 });
    b.set({ level: 1, rampMs: 0 });
    b.set({ level: 1, rampMs: 0 });
    await flush();
    expect(calls).toEqual([
      [0.5, 600],
      [1, 0],
    ]);
  });

  it('sends a verdict with no ramp, and draws no overlay while the shell takes it', async () => {
    const { b, calls, layer } = setup();
    b.set({ level: 1, rampMs: 0 });
    await flush();
    expect(calls).toEqual([[1, 0]]);
    expect(layer()).toBeNull();
  });

  it('uses the overlay when brightness is not listed, without sending', () => {
    const { b, shell, layer, lock } = setup({ listed: false });
    b.set({ level: 0.25, rampMs: 600 });
    expect(shell.brightness).not.toHaveBeenCalled();
    expect(layer()?.style.opacity).toBe('0.75');
    expect(layer()?.style.transition).toContain('600ms');
    expect(lock.requestQuiet).toHaveBeenCalled();
    b.dispose();
    expect(layer()).toBeNull();
  });

  it('gives a verdict no transition on the overlay', () => {
    const { b, layer } = setup({ listed: false });
    b.set({ level: 0.25, rampMs: 600 });
    b.set({ level: 1, rampMs: 0 });
    expect(layer()?.style.transition).toBe('none');
    expect(layer()?.style.opacity).toBe('0');
    b.dispose();
  });

  it.each(['UNSUPPORTED', 'NOT_PERMITTED'] as const)(
    'hands the backlight back and moves to the overlay on %s',
    async (code) => {
      const { b, calls, layer } = setup({ reply: { ok: false, code } });
      b.set({ level: 0.4, rampMs: 600 });
      await flush();
      expect(calls).toEqual([
        [0.4, 600],
        [null, 0],
      ]);
      expect(layer()?.style.opacity).toBe('0.6');
      b.set({ level: 0.2, rampMs: 0 });
      await flush();
      expect(calls).toHaveLength(2);
      expect(layer()?.style.opacity).toBe('0.8');
      b.dispose();
    },
  );

  it('keeps the shell on a timeout', async () => {
    const { b, calls, layer, reply } = setup({ reply: { ok: false, code: 'TIMEOUT' } });
    b.set({ level: 0.4, rampMs: 0 });
    await flush();
    reply({ ok: true });
    b.set({ level: 0.9, rampMs: 0 });
    await flush();
    expect(calls).toEqual([
      [0.4, 0],
      [0.9, 0],
    ]);
    expect(layer()).toBeNull();
  });

  it('never latches an overlay when a refusal lands after a switch to a staff type', async () => {
    const { b, calls, layer } = setup({ reply: { ok: false, code: 'NOT_PERMITTED' } });
    b.set({ level: 0.4, rampMs: 0 });
    b.setDeviceType('scanner');
    await flush();
    expect(layer()).toBeNull();
    expect(calls).toEqual([
      [0.4, 0],
      [null, 0],
    ]);
    b.set({ level: 0.2, rampMs: 0 });
    expect(layer()).toBeNull();
    expect(calls).toHaveLength(2);
  });

  it('sends and draws nothing for a type that does not own its backlight', () => {
    for (const type of ['scanner', 'operator', undefined]) {
      const { b, shell, layer } = setup({ type, listed: false });
      b.set({ level: 0.2, rampMs: 0 });
      expect(layer()).toBeNull();
      expect(shell.brightness).not.toHaveBeenCalled();
    }
  });

  it('re-requests the wake lock when the tab turns visible, and lets go on hide', () => {
    const { b, lock } = setup({ listed: false });
    b.set({ level: 0.5, rampMs: 0 });
    lock.requestQuiet.mockClear();
    const state = vi.spyOn(document, 'visibilityState', 'get');
    state.mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(lock.release).toHaveBeenCalled();
    state.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(lock.requestQuiet).toHaveBeenCalledTimes(1);
    state.mockRestore();
    b.dispose();
  });

  it('dispose hands the backlight back and drops the overlay and wake lock', async () => {
    const { b, calls, lock } = setup();
    b.set({ level: 0.2, rampMs: 600 });
    await flush();
    b.dispose();
    expect(calls.at(-1)).toEqual([null, 0]);
    expect(lock.release).toHaveBeenCalled();
  });

  it('dispose sends nothing when nothing was dimmed, and pagehide disposes', async () => {
    const idle = setup();
    idle.b.dispose();
    expect(idle.calls).toEqual([]);
    const { b, calls } = setup();
    b.set({ level: 0.2, rampMs: 0 });
    await flush();
    window.dispatchEvent(new Event('pagehide'));
    expect(calls.at(-1)).toEqual([null, 0]);
  });

  it('a refusal that lands after dispose does nothing', async () => {
    const { b, calls, layer, lock } = setup({ reply: { ok: false, code: 'NOT_PERMITTED' } });
    b.set({ level: 0.2, rampMs: 0 });
    b.dispose();
    await flush();
    expect(layer()).toBeNull();
    expect(lock.requestQuiet).not.toHaveBeenCalled();
    expect(calls).toEqual([
      [0.2, 0],
      [null, 0],
    ]);
  });

  it('a switch to a staff type releases the overlay, wake lock and listener', () => {
    const { b, layer, lock } = setup({ listed: false });
    b.set({ level: 0.5, rampMs: 0 });
    lock.release.mockClear();
    lock.requestQuiet.mockClear();
    b.setDeviceType('scanner');
    expect(layer()).toBeNull();
    expect(lock.release).toHaveBeenCalled();
    document.dispatchEvent(new Event('visibilitychange'));
    expect(lock.requestQuiet).not.toHaveBeenCalled();
  });

  it('reduced motion ramps nothing on the overlay', () => {
    const dim = createScreenDim(document, () => true);
    dim.set(0.3, 1200);
    expect(document.querySelector<HTMLElement>('[data-screen-dim]')?.style.transition).toBe('none');
    dim.clear();
  });

  it('resends the same level after a timeout, and not after ok', async () => {
    const { b, calls, reply } = setup({ reply: { ok: false, code: 'TIMEOUT' } });
    b.set({ level: 0.4, rampMs: 0 });
    b.set({ level: 0.4, rampMs: 0 });
    await flush();
    expect(calls).toHaveLength(1);
    b.set({ level: 0.4, rampMs: 0 });
    await flush();
    expect(calls).toHaveLength(2);
    reply({ ok: true });
    b.set({ level: 0.4, rampMs: 0 });
    await flush();
    expect(calls).toHaveLength(3);
    b.set({ level: 0.4, rampMs: 0 });
    await flush();
    expect(calls).toHaveLength(3);
  });

  it('hands the backlight back once on a switch to a staff type', async () => {
    const { b, calls } = setup();
    b.set({ level: 0.3, rampMs: 600 });
    await flush();
    b.setDeviceType('scanner');
    b.setDeviceType('operator');
    expect(calls).toEqual([
      [0.3, 600],
      [null, 0],
    ]);
  });

  it('resends the held level once after the shell resets', async () => {
    const { b, calls } = setup();
    b.set({ level: 0.3, rampMs: 0 });
    await flush();
    b.shellReset();
    await flush();
    b.set({ level: 0.3, rampMs: 0 });
    await flush();
    expect(calls).toEqual([
      [0.3, 0],
      [0.3, 0],
    ]);
  });
});
