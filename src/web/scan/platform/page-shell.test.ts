import { afterEach, describe, expect, it, vi } from 'vitest';
import { connectNativeReader } from '../input/native-reader.ts';
import { createBrightness } from './brightness.ts';
import { livePageShells, pageShell, resetPageShell } from './page-shell.ts';
import { createScreenDim } from './screen-dim.ts';

afterEach(() => {
  resetPageShell();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

function connect() {
  const sent: Record<string, unknown>[] = [];
  const bridge = {
    postMessage: (s: string) => sent.push(JSON.parse(s)),
    onmessage: null as ((e: { data: string }) => void) | null,
  };
  const client = connectNativeReader(
    {
      read: () => ({ track: 'i' }),
      cancelled: () => undefined,
      unsupported: () => undefined,
      shell: { setTimeout: () => undefined },
    },
    bridge,
  );
  const emit = (message: object) =>
    bridge.onmessage?.({ data: JSON.stringify({ version: 2, ...message }) });
  const ready = () => emit({ event: 'ready', features: ['brightness'] });
  return { sent, bridge, client, emit, ready };
}
const UNSUPPORTED = { ok: false, code: 'UNSUPPORTED' };

describe('pageShell', () => {
  it('is a stub before connect: has() false, brightness refuses, never throws', async () => {
    expect(pageShell.has('brightness')).toBe(false);
    await expect(pageShell.brightness(0.5, 0)).resolves.toEqual(UNSUPPORTED);
  });

  it('a handle taken before connect sees the real shell after, and the stub after disconnect', async () => {
    const early = pageShell;
    const a = connect();
    a.ready();
    expect(early.has('brightness')).toBe(true);
    const sentBefore = a.sent.length;
    const op = early.brightness(0.5, 0);
    const message = a.sent[sentBefore] as { id: string; op: string; level: number };
    expect(message).toMatchObject({ op: 'brightness', level: 0.5 });
    a.emit({ event: 'shellResult', id: message.id, ok: true });
    await expect(op).resolves.toEqual({ ok: true });
    a.client?.dispose();
    expect(early.has('brightness')).toBe(false);
    await expect(early.brightness(1, 0)).resolves.toEqual(UNSUPPORTED);
    const b = connect();
    b.ready();
    expect(early.has('brightness')).toBe(true);
  });

  it('settles a pending op as not-connected on disconnect', async () => {
    const a = connect();
    a.ready();
    const op = pageShell.brightness(0.5, 0);
    a.client?.dispose();
    await expect(op).resolves.toEqual(UNSUPPORTED);
  });

  it('a second connect replaces the first: pending settles, one gate live', async () => {
    const a = connect();
    a.ready();
    const sentBefore = a.sent.length;
    const op = pageShell.brightness(0.5, 0);
    const id = (a.sent[sentBefore] as { id: string }).id;
    expect(livePageShells()).toBe(1);
    const b = connect();
    expect(livePageShells()).toBe(1);
    await expect(op).resolves.toEqual(UNSUPPORTED);
    // The old bridge is deaf: a late result there changes nothing, and the new shell starts empty.
    a.emit({ event: 'shellResult', id, ok: true });
    expect(pageShell.has('brightness')).toBe(false);
    b.ready();
    expect(pageShell.has('brightness')).toBe(true);
    a.client?.dispose();
    expect(pageShell.has('brightness')).toBe(true);
    expect(livePageShells()).toBe(1);
  });

  it('featuresChanged triggers shellReset once per ready', async () => {
    const a = connect();
    const dim = createScreenDim(document, () => false);
    const b = createBrightness(pageShell, {
      deviceType: 'customer',
      dim,
      wakeLock: { requestQuiet: vi.fn(), release: vi.fn() },
    });
    const reset = vi.spyOn(b, 'shellReset');
    // The spy replaces the method on the object the subscription calls through.
    a.ready();
    expect(reset).toHaveBeenCalledTimes(1);
    a.emit({ event: 'capabilities', features: ['brightness'] });
    expect(reset).toHaveBeenCalledTimes(2);
    b.dispose();
    a.ready();
    expect(reset).toHaveBeenCalledTimes(2);
  });

  it('resends the held level after a ready', async () => {
    const a = connect();
    const b = createBrightness(pageShell, {
      deviceType: 'customer',
      dim: createScreenDim(document, () => false),
      wakeLock: { requestQuiet: vi.fn(), release: vi.fn() },
    });
    a.ready();
    b.set({ level: 0.5, rampMs: 0 });
    const ops = () => a.sent.filter((m) => m.op === 'brightness').length;
    expect(ops()).toBe(1);
    a.ready();
    expect(ops()).toBe(2);
    b.dispose();
  });
});

describe('createScreenDim without matchMedia', () => {
  it('treats reduced motion as off', () => {
    vi.stubGlobal('matchMedia', undefined);
    Reflect.deleteProperty(window, 'matchMedia');
    const dim = createScreenDim(document);
    dim.set(0.5, 600);
    expect(document.querySelector<HTMLElement>('[data-screen-dim]')?.style.transition).toContain(
      '600ms',
    );
  });
});
