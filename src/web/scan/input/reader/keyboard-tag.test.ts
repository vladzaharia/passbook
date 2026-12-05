import { describe, expect, it } from 'vitest';
import { parseKeyboardTag } from './keyboard-tag.ts';

const named = { role: 'scan' as const, settings: { use: true, connection: 'keyboard' as const } };
const kb = (uid: string) => ({ uid, tech: 'unknown', source: 'keyboard' });

describe('parseKeyboardTag', () => {
  it('drops a prefixed code while a slot is active, even a bad UID', () => {
    expect(parseKeyboardTag('`04A2B3C4', { ...named, slotActive: true })).toBe('drop');
    expect(parseKeyboardTag('`E0040100AABBCCDD', { ...named, slotActive: true })).toBe('drop');
  });

  it('a slot does not touch a plain code', () => {
    expect(parseKeyboardTag('4006381333931', { ...named, slotActive: true })).toBeNull();
  });

  it.each([
    ['`04A2B3C4', kb('04a2b3c4')],
    ['`04A2B3C4D5E6F7', kb('04a2b3c4d5e6f7')],
    ['`04a2b3c4d5e6f708aabb', kb('04a2b3c4d5e6f708aabb')],
  ])('prefixed %s is a keyboard tag', (code, tag) => {
    expect(parseKeyboardTag(code, named)).toEqual(tag);
  });

  it('a prefixed code with a bad UID (8-byte FeliCa or 15693) is an empty tag', () => {
    expect(parseKeyboardTag('`E0040100AABBCCDD', named)).toEqual({
      tech: 'unknown',
      source: 'keyboard',
    });
    expect(parseKeyboardTag('`04A2B3', named)).toEqual({ tech: 'unknown', source: 'keyboard' });
  });

  it('stays a code without a keyboard reader in the settings', () => {
    expect(parseKeyboardTag('`04A2B3C4', { role: 'scan', settings: null })).toBeNull();
    expect(
      parseKeyboardTag('`04A2B3C4', {
        role: 'scan',
        settings: { use: false, connection: 'keyboard' },
      }),
    ).toBeNull();
    expect(
      parseKeyboardTag('`04A2B3C4', { role: 'scan', settings: { use: true, connection: 'usb' } }),
    ).toBeNull();
  });

  it('leaves unprefixed codes alone outside the assign step', () => {
    expect(parseKeyboardTag('04A2B3C4', named)).toBeNull();
    expect(parseKeyboardTag('4006381333931', named)).toBeNull();
    expect(parseKeyboardTag('ABC123', named)).toBeNull();
  });

  it('the assign step reads a bare ID-shaped code as a tag, with or without a reader setting', () => {
    const ctx = { role: 'scan' as const, settings: null, assignStep: true };
    expect(parseKeyboardTag('04A2B3C4', ctx)).toEqual(kb('04a2b3c4'));
    expect(parseKeyboardTag('4006381333931', ctx)).toBeNull();
    expect(parseKeyboardTag('ABC12', ctx)).toBeNull();
  });

  it('a kiosk reads keyboard tags only once the staff menu pinned the reader', () => {
    const kiosk = { role: 'kiosk' as const, settings: named.settings };
    expect(parseKeyboardTag('`04A2B3C4', kiosk)).toBeNull();
    expect(parseKeyboardTag('`04A2B3C4', { ...kiosk, staffMenuPinned: true })).toEqual(
      kb('04a2b3c4'),
    );
    expect(
      parseKeyboardTag('`04A2B3C4', {
        role: 'kiosk',
        staffMenuPinned: true,
        settings: { use: false, connection: 'keyboard' },
      }),
    ).toBeNull();
  });
});
