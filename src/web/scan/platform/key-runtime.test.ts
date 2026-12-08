import { describe, expect, it } from 'vitest';
import type { ReaderState } from '../../../shared/contracts/reader-bridge.ts';
import { usbKeyReader } from './key-runtime.ts';

const reader = (over: Partial<ReaderState>): ReaderState =>
  ({
    id: 'r1',
    transport: 'usb',
    state: 'ready',
    passThrough: true,
    mode: 'read',
    ...over,
  }) as ReaderState;

describe('usbKeyReader', () => {
  it('picks a ready USB reader that passes frames through', () => {
    expect(usbKeyReader([reader({})])).toBe('r1');
  });
  it('never picks a Bluetooth reader, even with pass-through', () => {
    expect(usbKeyReader([reader({ transport: 'bluetooth' })])).toBeNull();
    expect(usbKeyReader([reader({ transport: 'web-bluetooth' })])).toBeNull();
  });
  it('skips a USB reader that is not ready or has no pass-through', () => {
    expect(usbKeyReader([reader({ state: 'connecting' } as never)])).toBeNull();
    expect(usbKeyReader([reader({ passThrough: false })])).toBeNull();
  });
  it('finds the USB one among several', () => {
    expect(usbKeyReader([reader({ id: 'ble', transport: 'bluetooth' }), reader({ id: 'u' })])).toBe(
      'u',
    );
  });
});
