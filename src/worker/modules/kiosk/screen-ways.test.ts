import { describe, expect, it } from 'vitest';
import { hexOf, kioskMediaOf, kioskWaysOf } from './screen-ways.ts';

const reader = (state: string, transport: string | null = 'usb') => ({ state, transport });

describe('kioskWaysOf', () => {
  it.each([
    ['no heartbeat', null, true, []],
    ['camera unknown', { camera: 'unknown', nfcReader: null }, true, []],
    ['camera unavailable', { camera: 'unavailable', nfcReader: null }, true, []],
    ['camera available', { camera: 'available', nfcReader: null }, true, ['camera']],
    [
      'reader ready and in use',
      { camera: 'unavailable', nfcReader: reader('ready') },
      true,
      ['nfc'],
    ],
    ['reader ready, not in use', { camera: 'unavailable', nfcReader: reader('ready') }, false, []],
    [
      'reader disconnected',
      { camera: 'available', nfcReader: reader('disconnected') },
      true,
      ['camera'],
    ],
    ['reader erroring', { camera: 'available', nfcReader: reader('error') }, true, ['camera']],
    [
      'keyboard-mode reader still taps',
      { camera: 'available', nfcReader: reader('keyboard', 'keyboard') },
      true,
      ['nfc', 'camera'],
    ],
    [
      'reader and camera, ranked',
      { camera: 'available', nfcReader: reader('ready') },
      true,
      ['nfc', 'camera'],
    ],
  ])('%s', (_name, report, inUse, expected) => {
    expect(kioskWaysOf(report, inUse)).toEqual(expected);
  });
});

describe('kioskMediaOf', () => {
  const base = { ways: ['camera'] as const, hasPasses: true, nfcTags: false };
  it('leads with the phone wallet, then tag, then print; never code', () => {
    expect(kioskMediaOf({ ways: ['nfc', 'camera'], hasPasses: true, nfcTags: true })).toEqual([
      'wallet',
      'tag',
      'print',
    ]);
    expect(kioskMediaOf(base)).toEqual(['wallet', 'print']);
    expect(kioskMediaOf({ ...base, ways: ['nfc'] })).toEqual(['wallet']);
    expect(kioskMediaOf({ ...base, ways: ['nfc'], nfcTags: true })).toEqual(['wallet', 'tag']);
  });
  it('is empty with no way or no pass', () => {
    expect(kioskMediaOf({ ...base, ways: [] })).toEqual([]);
    expect(kioskMediaOf({ ...base, hasPasses: false })).toEqual([]);
  });
});

describe('hexOf', () => {
  it('normalises pass colours', () => {
    expect(hexOf('rgb(255, 0, 16)', '#000000')).toBe('#ff0010');
    expect(hexOf('#ABC', '#000000')).toBe('#aabbcc');
    expect(hexOf('#AABBCC', '#000000')).toBe('#aabbcc');
    expect(hexOf('rgb(300,0,0)', '#123456')).toBe('#123456');
    expect(hexOf(undefined, '#123456')).toBe('#123456');
    expect(hexOf('red', '#123456')).toBe('#123456');
  });
});
