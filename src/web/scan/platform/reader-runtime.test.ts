import { describe, expect, it } from 'vitest';
import { parseKeyboardTag } from '../input/reader/keyboard-tag.ts';
import { createReaderRuntime } from './reader-runtime.ts';

const make = (role: string | undefined, ready = false) =>
  createReaderRuntime({
    clock: { now: () => 0 },
    notice: () => undefined,
    role: () => role,
    externalReady: () => ready,
  });

describe('reader runtime', () => {
  it('maps the device role and uses the contract default for `use`', () => {
    expect(make('scan').native.use()).toBe(true);
    expect(make('kiosk').native.use()).toBe(false);
    expect(make('kiosk').native.role()).toBe('kiosk');
    expect(make('customer').native.use()).toBe(false);
  });

  it('never names a keyboard reader yet, so a prefixed code is not a tag', () => {
    const ctx = make('scan').keyboardTag();
    expect(ctx.settings).toBeNull();
    expect(parseKeyboardTag('`04A2B3C4', ctx)).toBeNull();
  });

  it('reports a slot as active while a native reader is ready', () => {
    expect(make('scan', true).keyboardTag().slotActive).toBe(true);
    expect(make('scan', false).keyboardTag().slotActive).toBe(false);
  });

  it('advertises readers by role', () => {
    expect(make('scan').native.advertise()).toBe(true);
    expect(make('kiosk').native.advertise()).toBe(false);
    expect(make('customer').native.advertise()).toBe(false);
    expect(make('monitor').native.advertise()).toBe(false);
    expect(make(undefined).native.advertise()).toBe(false);
    const k = createReaderRuntime({
      clock: { now: () => 0 },
      notice: () => undefined,
      role: () => 'kiosk',
      externalReady: () => false,
      kioskNfcReaderUse: () => true,
    });
    expect(k.native.advertise()).toBe(true);
  });

  it('tells listeners when the readers change', () => {
    const r = make('scan');
    let n = 0;
    const off = r.view.onReadersChange(() => void n++);
    r.native.onReaders();
    off();
    r.native.onReaders();
    expect(n).toBe(1);
  });
});
