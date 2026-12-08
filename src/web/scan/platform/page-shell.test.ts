import { afterEach, describe, expect, it, vi } from 'vitest';
import { connectNativeReader } from '../input/native-reader.ts';
import { createBrightness } from './brightness.ts';
import { connectPageBridge } from './page-bridge.ts';
import { livePageShells, pageShell, resetPageShell } from './page-shell.ts';
import { createScreenDim } from './screen-dim.ts';

afterEach(() => {
  resetPageShell();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

function connect(
  shared?: { postMessage(s: string): void; onmessage: ((e: { data: string }) => void) | null },
  read = vi.fn(() => ({ track: 'i' })),
) {
  const sent: Record<string, unknown>[] = [];
  const bridge = shared ?? {
    postMessage: (s: string) => sent.push(JSON.parse(s)),
    onmessage: null as ((e: { data: string }) => void) | null,
  };
  const client = connectNativeReader(
    {
      read,
      cancelled: () => undefined,
      unsupported: () => undefined,
      shell: { setTimeout: () => undefined },
    },
    bridge,
  );
  const emit = (message: object) =>
    bridge.onmessage?.({ data: JSON.stringify({ version: 2, ...message }) });
  const ready = () => emit({ event: 'ready', features: ['brightness'] });
  // The page's one connection; disposing it is the page going away.
  const page = connectPageBridge(bridge);
  return { sent, bridge, client, page, emit, ready, read };
}
const flush = () => new Promise((r) => setTimeout(r, 0));
const UNSUPPORTED = { ok: false, code: 'TIMEOUT' };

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
    expect(early.has('brightness')).toBe(true);
    a.page?.dispose();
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
    a.page?.dispose();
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

  it('two readers on one bridge share the shell: the op stays, the newest takes scans', async () => {
    const sent: Record<string, unknown>[] = [];
    const shared = {
      postMessage: (s: string) => sent.push(JSON.parse(s)),
      onmessage: null as ((e: { data: string }) => void) | null,
    };
    const a = connect(shared);
    a.ready();
    const sentBefore = sent.length;
    const settled = vi.fn();
    void pageShell.brightness(0.5, 0).then(settled);
    const id = (sent[sentBefore] as { id: string }).id;
    const b = connect(shared);
    expect(b.page).toBe(a.page);
    // No new hello, so no new `ready`: the second reader is handed the state the bridge already holds.
    b.emit({ event: 'scan', id: 'n-1', source: 'barcode', value: 'X' });
    expect(b.read).toHaveBeenCalledTimes(1);
    expect(a.read).not.toHaveBeenCalled();
    b.emit({ event: 'shellResult', id, ok: true });
    await flush();
    expect(settled).toHaveBeenCalledWith({ ok: true });
    b.client?.dispose();
    a.emit({ event: 'scan', id: 'n-2', source: 'barcode', value: 'Y' });
    expect(a.read).toHaveBeenCalledTimes(1);
    a.client?.dispose();
    expect(shared.onmessage).not.toBeNull();
    expect(pageShell.has('brightness')).toBe(true);
    expect(livePageShells()).toBe(1);
  });

  it('settles each pending op once; a late reply after the replace is ignored', async () => {
    const a = connect();
    a.ready();
    const sentBefore = a.sent.length;
    const settled = vi.fn();
    void pageShell.brightness(0.5, 0).then(settled);
    const id = (a.sent[sentBefore] as { id: string }).id;
    const b = connect();
    b.ready();
    a.emit({ event: 'shellResult', id, ok: true });
    await flush();
    expect(settled).toHaveBeenCalledTimes(1);
    expect(settled).toHaveBeenCalledWith(UNSUPPORTED);
    expect(b.sent.filter((m) => m.op === 'brightness')).toEqual([]);
  });

  it('an op cut off by a disconnect does not latch the overlay; after reconnect the shell gets the level', async () => {
    const a = connect();
    a.ready();
    const b = createBrightness(pageShell, {
      deviceType: 'customer',
      dim: createScreenDim(document, () => false),
      wakeLock: { requestQuiet: vi.fn(), release: vi.fn() },
    });
    b.set({ level: 0.5, rampMs: 0 });
    a.client?.dispose();
    await flush();
    const c = connect();
    c.ready();
    await flush();
    expect(c.sent.filter((m) => m.op === 'brightness')).toMatchObject([{ level: 0.5 }]);
    expect(document.querySelector('[data-screen-dim]')).toBeNull();
    b.dispose();
  });

  it('a late result under an old connection id does not resolve the new op', async () => {
    const shared = {
      sent: [] as Record<string, unknown>[],
      postMessage(s: string) {
        this.sent.push(JSON.parse(s));
      },
      onmessage: null as ((e: { data: string }) => void) | null,
    };
    const a = connect(shared);
    a.ready();
    void pageShell.brightness(0.5, 0);
    const oldId = (shared.sent.filter((m) => m.op === 'brightness').at(-1) as { id: string }).id;
    const b = connect(shared);
    b.ready();
    const settled = vi.fn();
    void pageShell.brightness(0.25, 0).then(settled);
    const newId = (shared.sent.filter((m) => m.op === 'brightness').at(-1) as { id: string }).id;
    expect(newId).not.toBe(oldId);
    b.emit({ event: 'shellResult', id: oldId, ok: true });
    await flush();
    expect(settled).not.toHaveBeenCalled();
    b.emit({ event: 'shellResult', id: newId, ok: true });
    await flush();
    expect(settled).toHaveBeenCalledWith({ ok: true });
  });

  it('replace during an open tag read cancels it with tagCancel, and its late cancelled spares the new reader', async () => {
    const sent: Record<string, unknown>[] = [];
    const shared = {
      postMessage: (s: string) => sent.push(JSON.parse(s)),
      onmessage: null as ((e: { data: string }) => void) | null,
    };
    const a = connect(shared);
    a.ready();
    const tag = a.client?.tagRead('Hold a tag');
    expect(tag).toBeTruthy();
    const b = connect(shared);
    expect(sent.some((m) => m.op === 'tagCancel' && m.id === tag)).toBe(true);
    expect(sent.some((m) => m.op === 'tagSessionEnd')).toBe(false);
    b.ready();
    b.emit({ event: 'scan', id: 'n-1', source: 'barcode', value: 'X' });
    b.emit({ event: 'cancelled', id: tag });
    expect(b.client?.unanswered()).toEqual(['i']);
    expect(b.read).toHaveBeenCalledTimes(1);
  });

  it('hands the backlight back whichever of reader and brightness goes first', async () => {
    const nulls = (s: Record<string, unknown>[]) =>
      s.filter((m) => m.op === 'brightness' && m.level === null).length;
    const make = () =>
      createBrightness(pageShell, {
        deviceType: 'customer',
        dim: createScreenDim(document, () => false),
        wakeLock: { requestQuiet: vi.fn(), release: vi.fn() },
      });
    const a = connect();
    a.ready();
    const b = make();
    b.set({ level: 0.5, rampMs: 0 });
    a.client?.dispose();
    b.dispose();
    expect(nulls(a.sent)).toBe(1);
    resetPageShell();
    const c = connect();
    c.ready();
    const d = make();
    d.set({ level: 0.5, rampMs: 0 });
    d.dispose();
    c.client?.dispose();
    expect(nulls(c.sent)).toBe(1);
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
