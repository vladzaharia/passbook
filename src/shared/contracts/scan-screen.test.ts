import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  ACCEPTED_PASS_CAP,
  canonicalScreenInfo,
  KioskScreenReadSchema,
  ScreenAcceptedPassSchema,
  ScreenInfoReadObjectSchema,
  ScreenInfoReadSchema,
  SCREEN_POSTER_CAP,
  ScreenInfoSchema,
} from './scan-screen.ts';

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
  marks: [],
};

describe('ScreenInfoSchema', () => {
  it('parses a full and an empty info', () => {
    expect(ScreenInfoSchema.safeParse(info).success).toBe(true);
    expect(
      ScreenInfoSchema.safeParse({
        rev: info.rev,
        media: [],
        passes: [],
        more: 0,
        ways: [],
        marks: [],
      }).success,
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
  it('caps the marks at four shas', () => {
    const sha = 'b'.repeat(64);
    expect(ScreenInfoSchema.safeParse({ ...info, marks: [sha, sha, sha, sha] }).success).toBe(true);
    expect(ScreenInfoSchema.safeParse({ ...info, marks: [sha, sha, sha, sha, sha] }).success).toBe(
      false,
    );
    expect(ScreenInfoSchema.safeParse({ ...info, marks: ['not-a-sha'] }).success).toBe(false);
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

describe('reading a newer server', () => {
  // The strict forms are for what a server writes; a shipped client reads with these.
  const newer = {
    ...info,
    future: true,
    passes: [{ ...pass, future: true }],
  };
  it('drops keys an old client does not know, at the top and on a pass', () => {
    const parsed = ScreenInfoReadSchema.parse(newer);
    expect(parsed).not.toHaveProperty('future');
    expect(parsed?.passes[0]).not.toHaveProperty('future');
    expect(parsed?.passes[0]?.name).toBe('Day pass');
    expect(ScreenInfoSchema.safeParse(newer).success).toBe(false);
  });
  it('reads an absent liveCodeMark as false and keeps a true one', () => {
    expect(ScreenInfoReadSchema.parse(info)?.liveCodeMark).toBe(false);
    expect(ScreenInfoReadSchema.parse({ ...info, liveCodeMark: true })?.liveCodeMark).toBe(true);
    expect(ScreenInfoSchema.safeParse({ ...info, liveCodeMark: true }).success).toBe(true);
  });
  it('reads an unreadable body as absent', () => {
    expect(ScreenInfoReadSchema.parse({ ...info, rev: 'xyz' })).toBeUndefined();
    expect(ScreenInfoReadSchema.parse(undefined)).toBeUndefined();
  });
  it('gives a kiosk the same tolerance and only its fields', () => {
    const parsed = KioskScreenReadSchema.parse(newer);
    expect(Object.keys(parsed ?? {}).sort()).toEqual(
      ['liveCodeMark', 'marks', 'media', 'more', 'passes', 'rev', 'ways'].sort(),
    );
  });
});

describe('canonicalScreenInfo', () => {
  const body = { media: info.media, passes: [pass], more: 3, ways: ['camera'], marks: [] } as never;
  it('is the same text for upper and lower case hex colors', () => {
    const upper = {
      ...(body as object),
      passes: [{ ...pass, colors: { bg: '#AABBCC', fg: '#FFFFFF', label: '#CCDDEE' } }],
    } as never;
    const lower = {
      ...(body as object),
      passes: [{ ...pass, colors: { bg: '#aabbcc', fg: '#ffffff', label: '#ccddee' } }],
    } as never;
    expect(canonicalScreenInfo(upper)).toBe(canonicalScreenInfo(lower));
  });
  it('does not depend on key order', () => {
    const reordered = { marks: [], ways: ['camera'], more: 3, passes: [pass], media: info.media };
    expect(canonicalScreenInfo(reordered as never)).toBe(canonicalScreenInfo(body));
  });
  it('changes with liveCodeMark and keeps the text of an absent or false one', () => {
    const on = canonicalScreenInfo({ ...(body as object), liveCodeMark: true } as never);
    expect(on).not.toBe(canonicalScreenInfo(body));
    expect(canonicalScreenInfo({ ...(body as object), liveCodeMark: false } as never)).toBe(
      canonicalScreenInfo(body),
    );
  });
  it('changes when a field does', () => {
    expect(canonicalScreenInfo({ ...(body as object), more: 4 } as never)).not.toBe(
      canonicalScreenInfo(body),
    );
  });
});

describe('ScreenInfo.posters', () => {
  const poster = { sha: 'a'.repeat(64), w: 1920, h: 1080, fx: 50, fy: 40 };
  const withPosters = { ...info, posters: [poster] };

  it('is optional: a pre-posters blob parses and reads as absent', () => {
    expect(ScreenInfoSchema.safeParse(info).success).toBe(true);
    const read = ScreenInfoReadSchema.parse(info);
    expect(read?.posters).toBeUndefined();
  });

  it('is read by a new reader and dropped by a pre-posters reader', () => {
    expect(ScreenInfoReadSchema.parse(withPosters)?.posters).toEqual([poster]);
    const before = ScreenInfoReadObjectSchema.omit({ posters: true }).parse(withPosters);
    expect(before).not.toHaveProperty('posters');
    expect(before.rev).toBe(info.rev);
  });

  it('is capped at five', () => {
    expect(SCREEN_POSTER_CAP).toBe(5);
    const five = Array.from({ length: 5 }, () => poster);
    expect(ScreenInfoSchema.safeParse({ ...info, posters: five }).success).toBe(true);
    expect(ScreenInfoSchema.safeParse({ ...info, posters: [...five, poster] }).success).toBe(false);
  });

  it('reads a bad posters value as absent without blanking the screen', () => {
    const read = ScreenInfoReadObjectSchema.parse({ ...info, posters: 'nope' });
    expect(read.posters).toBeUndefined();
    expect(read.passes).toBeDefined();
  });

  it('keeps rev input unchanged when empty or absent, and changes it when set', () => {
    const { rev: _rev, ...rest } = info;
    const base = canonicalScreenInfo(rest as never);
    expect(canonicalScreenInfo({ ...rest, posters: [] } as never)).toBe(base);
    expect(canonicalScreenInfo({ ...rest, posters: [poster] } as never)).not.toBe(base);
    expect(canonicalScreenInfo({ ...rest, posters: [poster] } as never)).toContain('"posters"');
  });
});
