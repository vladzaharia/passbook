import { describe, expect, it } from 'vitest';
import {
  contrastRatio,
  FOIL_RUN,
  LIVE_CODE_MIN_CONTRAST,
  LIVE_CODE_STOP_GAP,
  LIVE_CODE_SURFACES,
  type LiveCodeTheme,
  liveCodePaint,
} from './live-code-brand.ts';

const THEMES: readonly LiveCodeTheme[] = ['light', 'dark'];
const holds = (c: string, theme: LiveCodeTheme) =>
  LIVE_CODE_SURFACES[theme].every((bg) => contrastRatio(c, bg) >= LIVE_CODE_MIN_CONTRAST);
const brand = (accent: string, theme: LiveCodeTheme, primary?: string) =>
  liveCodePaint({ setting: 'brand', entitled: true, accent, primary, theme });

/** Ember Hall, Fernwood Club, Cloud Nine Studio from the design, and the edges of the range. */
const SAMPLES = [
  '#D7182A',
  '#111111',
  '#1F6B3A',
  '#F2E8CF',
  '#F4C2D7',
  '#C9DDF2',
  '#FFFFFF',
  '#000000',
  '#808080',
  '#FFE600',
  '#0047FF',
];

describe('liveCodePaint falls back to Foil Run', () => {
  it('when the setting is unset or foil, the plan lacks it, or there is no valid accent', () => {
    for (const theme of THEMES) {
      const foil = { mode: 'foil', ring: FOIL_RUN[theme].ring, head: FOIL_RUN[theme].head };
      expect(liveCodePaint({ entitled: true, accent: '#D7182A', theme })).toMatchObject(foil);
      expect(
        liveCodePaint({ setting: 'foil', entitled: true, accent: '#D7182A', theme }),
      ).toMatchObject(foil);
      // A downgrade: the stored `brand` stays, the render is Foil Run.
      expect(
        liveCodePaint({ setting: 'brand', entitled: false, accent: '#D7182A', theme }),
      ).toMatchObject(foil);
      expect(liveCodePaint({ setting: 'brand', entitled: true, theme })).toMatchObject(foil);
      expect(
        liveCodePaint({ setting: 'brand', entitled: true, accent: 'red', theme }),
      ).toMatchObject(foil);
    }
  });

  it('as a whole when no stop holds, like white on light', () => {
    expect(brand('#FFFFFF', 'light')).toMatchObject({ mode: 'foil', ring: FOIL_RUN.light.ring });
    expect(brand('#000000', 'dark')).toMatchObject({ mode: 'foil', ring: FOIL_RUN.dark.ring });
  });
});

describe('liveCodePaint in brand colours', () => {
  it('has the shape of Foil Run: three stops, a head, a halo, the beat', () => {
    for (const theme of THEMES)
      for (const accent of SAMPLES) {
        const p = brand(accent, theme);
        expect(p.ring).toHaveLength(3);
        expect(p.beat).toEqual([...p.ring, p.head]);
        for (const c of [...p.ring, p.head, p.halo]) expect(c).toMatch(/^#[0-9A-F]{6}$/);
      }
  });

  it('holds 3:1 on every surface per stop and theme, or uses that stop of Foil Run', () => {
    for (const theme of THEMES)
      for (const accent of SAMPLES)
        for (const primary of [undefined, '#1F6B3A', '#F4C2D7']) {
          const p = brand(accent, theme, primary);
          p.ring.forEach((c, i) => {
            const label = `${theme} ${accent} ${primary} stop ${i}`;
            if (p.from.ring[i] === 'foil') expect(c, label).toBe(FOIL_RUN[theme].ring[i]);
            else expect(holds(c, theme), label).toBe(true);
          });
          if (p.from.head !== 'foil')
            expect(holds(p.head, theme), `${theme} ${accent} head`).toBe(true);
        }
  });

  it('keeps a colour that holds as given and shifts one that does not', () => {
    const red = brand('#D7182A', 'light');
    expect(red.mode).toBe('brand');
    expect(red.ring[1]).toBe('#D7182A');
    expect(red.from.ring[1]).toBe('brand');
    const darkRed = brand('#D7182A', 'dark');
    expect(darkRed.from.ring[1]).toBe('shifted');
    expect(darkRed.ring[1]).not.toBe('#D7182A');
    expect(holds(darkRed.ring[1], 'dark')).toBe(true);
  });

  it('runs from the primary to the accent when the org has both', () => {
    const p = brand('#D7182A', 'light', '#1F6B3A');
    expect(p.ring[0]).toBe('#1F6B3A');
    expect(p.ring[2]).toBe('#D7182A');
    expect(p.from.ring).toEqual(['brand', 'brand', 'brand']);
  });

  it('steps the hue of a lone accent so the ring still sweeps', () => {
    const p = brand('#0047FF', 'light');
    expect(new Set(p.ring).size).toBe(3);
  });

  it('picks a head that stands apart from the ring and holds', () => {
    for (const theme of THEMES) {
      const p = brand('#D7182A', theme);
      expect(p.ring).not.toContain(p.head);
      expect(holds(p.head, theme)).toBe(true);
    }
  });

  it('reads lowercase hex as uppercase', () => {
    for (const theme of THEMES)
      expect(brand('#d7182a', theme, '#1f6b3a')).toEqual(brand('#D7182A', theme, '#1F6B3A'));
    expect(brand('#d7182a', 'light').ring[1]).toBe('#D7182A');
  });

  it('sweeps lightness for a grey accent so the ring is not flat', () => {
    const light = brand('#777777', 'light');
    expect(light.mode).toBe('brand');
    expect(light.ring[2]).toBe('#777777');
    expect(new Set(light.ring).size).toBe(3);
    const dark = brand('#777777', 'dark');
    expect(dark.from.ring).not.toContain('foil');
    expect(dark.ring.every((c) => holds(c, 'dark'))).toBe(true);
  });

  it('keeps a visible step between the ring stops and holds 3:1 after the contrast shift', () => {
    const greys = Array.from({ length: 17 }, (_, i) => {
      const v = (i * 16).toString(16).padStart(2, '0').toUpperCase();
      return `#${v}${v}${v}`;
    });
    const dist = (x: string, y: string) => {
      const lab = (hex: string) => {
        const [r = 0, g = 0, b = 0] = [1, 3, 5].map((k) => {
          const v = Number.parseInt(hex.slice(k, k + 2), 16) / 255;
          return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
        });
        const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
        const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
        const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
        return [
          0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
          1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
          0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
        ] as const;
      };
      const [a, b] = [lab(x), lab(y)];
      return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    };
    for (const accent of [...SAMPLES, ...greys])
      for (const theme of THEMES) {
        const p = brand(accent, theme);
        if (p.mode !== 'brand') continue;
        const label = `${theme} ${accent} ${p.ring.join(' ')}`;
        p.ring.forEach((c, i) => {
          if (p.from.ring[i] !== 'foil') expect(holds(c, theme), label).toBe(true);
        });
        for (const [i, j] of [
          [0, 1],
          [1, 2],
          [0, 2],
        ] as const)
          expect(dist(p.ring[i] as string, p.ring[j] as string), label).toBeGreaterThanOrEqual(
            LIVE_CODE_STOP_GAP - 1e-6,
          );
      }
  });

  it('keeps out-of-gamut steps in hue by reducing chroma, not clipping channels', () => {
    for (const accent of ['#FFE600', '#0047FF', '#00FF00'])
      for (const theme of THEMES) {
        const p = brand(accent, theme);
        for (const c of p.ring) expect(c).toMatch(/^#[0-9A-F]{6}$/);
        expect(new Set(p.ring).size, `${theme} ${accent}`).toBeGreaterThan(1);
      }
  });

  it('is pure: the same input paints the same', () => {
    expect(brand('#1F6B3A', 'dark', '#F2E8CF')).toEqual(brand('#1F6B3A', 'dark', '#F2E8CF'));
  });
});
