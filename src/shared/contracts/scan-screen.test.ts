import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ACCEPTED_PASS_CAP, ScreenAcceptedPassSchema, ScreenInfoSchema } from './scan-screen.ts';

const pass = {
  key: 'a1b2a1b2a1b2a1b2',
  name: 'Day pass',
  style: 'generic',
  colors: { bg: '#112233', fg: '#ffffff', label: '#cccccc' },
  art: { logo: null, strip: null, background: null, icon: null, logoText: null },
};
const info = {
  rev: 'fedcba9876543210',
  media: ['wallet', 'code'],
  passes: [pass],
  more: 3,
  ways: ['camera'],
};

describe('ScreenInfoSchema', () => {
  it('parses a full and an empty info', () => {
    expect(ScreenInfoSchema.safeParse(info).success).toBe(true);
    expect(
      ScreenInfoSchema.safeParse({ rev: info.rev, media: [], passes: [], more: 0, ways: [] })
        .success,
    ).toBe(true);
  });
  it('caps passes, media, ways and the overflow count', () => {
    const many = Array.from({ length: ACCEPTED_PASS_CAP + 1 }, () => pass);
    expect(ScreenInfoSchema.safeParse({ ...info, passes: many }).success).toBe(false);
    expect(ScreenInfoSchema.safeParse({ ...info, passes: many.slice(1) }).success).toBe(true);
    expect(
      ScreenInfoSchema.safeParse({ ...info, media: ['wallet', 'print', 'tag', 'code', 'code'] })
        .success,
    ).toBe(false);
    expect(
      ScreenInfoSchema.safeParse({ ...info, ways: ['reader', 'nfc', 'camera', 'typed', 'typed'] })
        .success,
    ).toBe(false);
    expect(ScreenInfoSchema.safeParse({ ...info, more: 101 }).success).toBe(false);
    expect(ScreenInfoSchema.safeParse({ ...info, more: -1 }).success).toBe(false);
  });
  it('bounds the names and the keys', () => {
    const named = (name: string) => ScreenAcceptedPassSchema.safeParse({ ...pass, name }).success;
    expect(named('a'.repeat(40))).toBe(true);
    expect(named('a'.repeat(41))).toBe(false);
    expect(ScreenAcceptedPassSchema.safeParse({ ...pass, key: 'not-hex' }).success).toBe(false);
    expect(ScreenInfoSchema.safeParse({ ...info, rev: 'xyz' }).success).toBe(false);
  });
  it('takes art as a sha-256 or null, colors as 6-digit hex', () => {
    const art = (logo: string | null) =>
      ScreenAcceptedPassSchema.safeParse({ ...pass, art: { ...pass.art, logo } }).success;
    expect(art('a'.repeat(64))).toBe(true);
    expect(art('a'.repeat(63))).toBe(false);
    expect(art('https://x.test/logo.png')).toBe(false);
    expect(
      ScreenAcceptedPassSchema.safeParse({ ...pass, colors: { ...pass.colors, bg: 'red' } })
        .success,
    ).toBe(false);
  });
  it('refuses any other key', () => {
    expect(ScreenInfoSchema.safeParse({ ...info, templateId: 't1' }).success).toBe(false);
    expect(
      ScreenInfoSchema.safeParse({ ...info, passes: [{ ...pass, templateId: 't1' }] }).success,
    ).toBe(false);
  });

  it('has no id-shaped key and no uuid field anywhere', () => {
    const json = JSON.stringify(z.toJSONSchema(ScreenInfoSchema));
    const names = [...json.matchAll(/"([A-Za-z]+)":\{/g)].map((match) => match[1] ?? '');
    for (const name of names) expect(name).not.toMatch(/(^id$|Id$|^uuid)/);
    expect(json).not.toContain('"format":"uuid"');
  });
});
