import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../lib/errors.ts';
import { type BridgeView, buildCaps, CAPS_INTERVAL_MS, startCapsReporter } from './caps.ts';

const native = (over: Record<string, unknown> = {}) =>
  ({
    nfc: { available: true, reading: true, formats: ['ndef', 'tag-write'] },
    ...over,
  }) as never;

function fakeBridge(
  init: Partial<{ features: string[]; native: unknown; readers: unknown[]; webNfc: boolean }> = {},
) {
  const s = {
    features: [] as string[],
    native: undefined as unknown,
    readers: [] as unknown[],
    webNfc: false,
    ...init,
  };
  const subs = new Set<() => void>();
  const view: BridgeView = {
    features: () => s.features,
    native: () => s.native as never,
    readers: () => s.readers as never,
    webNfc: () => s.webNfc,
    subscribe: (fn) => {
      subs.add(fn);
      return () => subs.delete(fn);
    },
  };
  return {
    s,
    view,
    change: () => {
      for (const f of subs) f();
    },
  };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('buildCaps keying', () => {
  const reader = (transport: string) => ({
    transport,
    state: 'ready',
    mode: 'app',
    passThrough: true,
    model: 'acr1252',
  });
  const feats = ['tagHold', 'tagProgram', 'readerHold', 'tagBlankLift'];
  it('built-in NFC reports keying only with tagBlankLift', () => {
    const on = fakeBridge({
      native: native(),
      features: ['tagHold', 'tagProgram', 'tagBlankLift'],
    });
    expect(buildCaps(on.view).tagWrite.sources[0]).toMatchObject({ keying: true });
    const off = fakeBridge({ native: native(), features: ['tagHold', 'tagProgram'] });
    expect(buildCaps(off.view).tagWrite.sources[0]).not.toHaveProperty('keying');
  });
  it('a USB reader reports keying; a Bluetooth reader never does', () => {
    const b = fakeBridge({ features: feats, readers: [reader('usb'), reader('bluetooth')] });
    const [usb, bt] = buildCaps(b.view).tagWrite.sources;
    expect(usb).toMatchObject({ transport: 'usb', keying: true });
    expect(bt).toMatchObject({ transport: 'bluetooth' });
    expect(bt).not.toHaveProperty('keying');
  });
});

describe('buildCaps', () => {
  it('reports built-in NFC with tiers and lock support from the features', () => {
    const b = fakeBridge({ native: native(), features: ['tagHold', 'tagProgram'] });
    expect(buildCaps(b.view).tagWrite.sources).toEqual([
      {
        source: 'builtin',
        transport: 'nfc',
        tiers: ['basic', 'link', 'secure'],
        lockable: true,
        program: true,
        holdVerified: true,
      },
    ]);
  });
  it('an app without hold checks is not lockable', () => {
    const b = fakeBridge({ native: native() });
    expect(buildCaps(b.view).tagWrite.sources[0]).toMatchObject({
      lockable: false,
      holdVerified: false,
      tiers: ['basic', 'link'],
    });
  });
  it('lists external readers and skips web bluetooth and keyboard ones', () => {
    const r = (transport: string, mode = 'app', state = 'ready') => ({
      transport,
      mode,
      state,
      model: 'acr1552u',
      passThrough: true,
    });
    const b = fakeBridge({
      native: native(),
      features: ['readerHold', 'tagProgram'],
      readers: [
        r('usb', 'app', 'card'),
        r('usb'),
        r('bluetooth'),
        r('web-bluetooth'),
        r('usb', 'keyboard'),
        r('usb', 'app', 'off'),
      ],
    });
    const out = buildCaps(b.view).tagWrite.sources.filter((x) => x.source === 'reader');
    expect(out.map((x) => [x.transport, x.program])).toEqual([
      ['usb', true],
      ['bluetooth', false],
    ]);
  });
  it('external readers are lockable only with firmware pass-through', () => {
    const rd = (passThrough: boolean) => ({
      transport: 'usb',
      mode: 'app',
      state: 'ready',
      model: 'x',
      passThrough,
    });
    const b = fakeBridge({ features: ['readerHold'], readers: [rd(false), rd(true)] });
    expect(buildCaps(b.view).tagWrite.sources.map((x) => x.lockable)).toEqual([false, true]);
  });
  it('built-in secure needs program and hold checks together', () => {
    const b = fakeBridge({ native: native(), features: ['tagProgram'] });
    expect(buildCaps(b.view).tagWrite.sources[0]).toMatchObject({
      tiers: ['basic', 'link'],
      program: false,
    });
  });
  it('a web bluetooth reader is never listed, even with a native shell', () => {
    const b = fakeBridge({
      native: native(),
      features: ['readerHold'],
      readers: [{ transport: 'web-bluetooth', mode: 'app', state: 'ready', passThrough: true }],
    });
    expect(buildCaps(b.view).tagWrite.sources.every((x) => x.source === 'builtin')).toBe(true);
  });
  it('web NFC only without a shell, and nothing with no NFC', () => {
    expect(buildCaps(fakeBridge({ webNfc: true }).view).tagWrite.sources[0]).toMatchObject({
      transport: 'web-nfc',
      tiers: ['basic'],
    });
    expect(buildCaps(fakeBridge().view).tagWrite.sources).toEqual([]);
  });
});

describe('startCapsReporter', () => {
  it('reports on boot, on a changing capability, and not on a no-op change', async () => {
    const b = fakeBridge();
    const put = vi.fn(async () => undefined);
    const stop = startCapsReporter({
      view: b.view,
      put,
      setInterval: () => 1,
      clearInterval: () => undefined,
    });
    expect(put).toHaveBeenCalledTimes(1);
    b.change();
    expect(put).toHaveBeenCalledTimes(1);
    b.s.native = native();
    b.change();
    expect(put).toHaveBeenCalledTimes(2);
    stop();
  });
  it('reports again after the bridge changes back to a different report', () => {
    const b = fakeBridge();
    const put = vi.fn(async () => undefined);
    startCapsReporter({ view: b.view, put, setInterval: () => 1, clearInterval: () => undefined });
    b.s.webNfc = true;
    b.change();
    b.s.webNfc = false;
    b.change();
    expect(put).toHaveBeenCalledTimes(3);
  });
  it('reports on the interval', () => {
    const b = fakeBridge();
    const put = vi.fn(async () => undefined);
    let tickFn: () => void = () => undefined;
    let ms = 0;
    startCapsReporter({
      view: b.view,
      put,
      setInterval: (fn, m) => {
        tickFn = fn;
        ms = m;
        return 1;
      },
      clearInterval: () => undefined,
    });
    expect(ms).toBe(CAPS_INTERVAL_MS);
    tickFn();
    expect(put).toHaveBeenCalledTimes(2);
  });
  it('a 404 from an older Worker is silent', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const put = vi.fn(async () => {
      throw new ApiError({ status: 404, code: 'NOT_FOUND' });
    });
    startCapsReporter({
      view: fakeBridge().view,
      put,
      setInterval: () => 1,
      clearInterval: () => undefined,
    });
    await tick();
    expect(info).not.toHaveBeenCalled();
    info.mockRestore();
  });
  it('another failure is logged by code', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const put = vi.fn(async () => {
      throw new ApiError({ status: 500, code: 'x' });
    });
    startCapsReporter({
      view: fakeBridge().view,
      put,
      setInterval: () => 1,
      clearInterval: () => undefined,
    });
    await tick();
    expect(info).toHaveBeenCalledWith('scan.tag_job.caps_failed');
    info.mockRestore();
  });
});
