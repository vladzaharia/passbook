import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { resolveTheme } from '../../../tools/lib/css-tokens.ts';
import { readSources, tokenSheet } from '../../../tools/lib/ssr-tokens.ts';

const rules = tokenSheet(readSources(process.cwd()));
const THEMES = [
  ['light', { system: 'light', attr: 'light' }],
  ['dark', { system: 'dark', attr: 'dark' }],
  ['light by system', { system: 'light' }],
  ['dark by system', { system: 'dark' }],
] as const;
const TONES = ['ok', 'heads-up', 'refused', 'system'] as const;

type Rgb = [number, number, number];
const hex = (value: string): Rgb => {
  const m = /^#([0-9a-f]{6})$/i.exec(value.trim());
  if (!m?.[1]) throw new Error(`not a hex colour: ${value}`);
  const n = Number.parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
/** A colour token: a hex, or the `color-mix(in srgb, A p%, B)` the wash tokens resolve to. */
function colour(value: string): Rgb {
  const mix = /^color-mix\(in srgb,\s*(#[0-9a-f]{6})\s+(\d+)%,\s*(#[0-9a-f]{6})\)$/i.exec(value);
  if (!mix?.[1] || !mix[2] || !mix[3]) return hex(value);
  const [a, b, p] = [hex(mix[1]), hex(mix[3]), Number(mix[2]) / 100];
  return a.map((c, i) => c * p + (b[i] ?? 0) * (1 - p)) as Rgb;
}
const lum = (rgb: Rgb) => {
  const [r = 0, g = 0, b = 0] = rgb.map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
};

describe('tone tokens', () => {
  for (const [name, env] of THEMES) {
    const tokens = resolveTheme(rules, env);
    const get = (token: string) => {
      const v = tokens.get(token);
      if (!v) throw new Error(`${token} is not defined in ${name}`);
      return colour(v);
    };

    it(`keeps band text at 4.5:1 and the glyph at 3:1 per tone (${name})`, () => {
      for (const tone of TONES) {
        const wash = get(`--pk-tone-${tone}-wash`);
        expect(ratio(get(`--pk-tone-${tone}`), wash), `${tone} text`).toBeGreaterThanOrEqual(4.5);
        expect(ratio(get('--pk-text-strong'), wash), `${tone} headline`).toBeGreaterThanOrEqual(
          4.5,
        );
        expect(
          ratio(get(`--pk-tone-${tone}`), get('--pk-surface-page')),
          `${tone} glyph`,
        ).toBeGreaterThanOrEqual(3);
      }
    });

    it(`keeps the slate readable (${name})`, () => {
      const bg = get('--pk-slate-bg');
      expect(ratio(get('--pk-slate-fg'), bg), 'slate text').toBeGreaterThanOrEqual(4.5);
      expect(ratio(get('--pk-slate-line'), bg), 'slate line').toBeGreaterThanOrEqual(3);
    });

    it(`washes 10 % in light and 14 % in dark (${name})`, () => {
      const wash = tokens.get('--pk-tone-wash');
      expect(wash).toBe(
        env.system === 'light' && (env as { attr?: string }).attr !== 'dark' ? '10%' : '14%',
      );
    });
  }
});

/** The scanner's verdict glyphs (`scan/result/verdict-glyph.tsx`): the mark is drawn in `--scan-<tone>-on` over a shape filled `--scan-<tone>`. The tokens are theme-invariant, so one check covers both themes; a test pins that no theme block redefines them. */
describe('scanner verdict glyph marks', () => {
  const css = readFileSync('src/web/scan/ui/scan.css', 'utf8');
  const disc = readFileSync('src/web/scan/ui/scan-vglyph.css', 'utf8');
  const hero = readFileSync('src/web/scan/result/result.css', 'utf8');
  const token = (name: string) => {
    const m = new RegExp(`${name}:\\s*(#[0-9a-f]{6})`, 'i').exec(css);
    if (!m?.[1]) throw new Error(`${name} is not a hex colour in scan.css`);
    return hex(m[1]);
  };
  const rule = (sheet: string, selector: string) => {
    const at = sheet.indexOf(`${selector} {`);
    if (at < 0) throw new Error(`${selector} is missing`);
    return sheet.slice(at, sheet.indexOf('}', at));
  };
  const GLYPHS = [
    ['ok', 'ok', 'check'],
    ['heads_up', 'heads', '!'],
    ['refused', 'refused', 'x'],
    ['system', 'system', 'pause bars'],
  ] as const;
  for (const [kind, tone, mark] of GLYPHS) {
    it(`keeps the ${mark} at 3:1 on the ${tone} fill`, () => {
      expect(
        ratio(token(`--scan-${tone}-on`), token(`--scan-${tone}`)),
        `${tone} mark`,
      ).toBeGreaterThanOrEqual(3);
    });
    it(`maps the disc ${kind} to the ${tone} tokens`, () => {
      const r = rule(disc, `.scan-vglyph[data-kind="${kind}"]`);
      expect(r).toContain(`--vg-fill: var(--scan-${tone});`);
      expect(r).toContain(`--vg-on: var(--scan-${tone}-on);`);
    });
    if (kind !== 'system')
      it(`maps the hero ${kind} to the ${tone} tokens`, () => {
        const r = rule(hero, `.scan-result[data-kind="${kind}"]`);
        const w = { ok: 'ok', heads_up: 'warn', refused: 'bad' }[kind as 'ok'];
        expect(r).toContain(`--v: var(--w-${w}-frame);`);
        expect(r).toContain(`--v-sheet: var(--w-${w}-sheet);`);
        expect(r).toContain(`--v-on: var(--w-${w}-sheet);`);
      });
  }
  it('draws checking and choose in the system tokens', () => {
    const r = rule(disc, '.scan-vglyph');
    expect(r).toContain('var(--scan-system)');
    expect(r).toContain('var(--scan-system-on)');
    expect(rule(hero, '.scan-result')).toContain('--v: var(--w-neu-frame);');
    expect(rule(hero, '.scan-result')).toContain('--v-on: var(--w-neu-sheet);');
  });
  it('keeps the scanner tokens out of the theme blocks', () => {
    expect(css.match(/--scan-(ok|heads|refused|system)(-on)?:/g)?.length).toBe(8);
  });
});

describe('scanner state tokens', () => {
  const STATES = [
    ['ok', 'ok'],
    ['warn', 'caution'],
    ['bad', 'error'],
    ['neu', 'neutral'],
    ['dec', 'decide'],
    ['off', 'offline'],
  ] as const;
  type Env = Parameters<typeof resolveTheme>[1];
  const scope = (cls: string) => {
    const raw = new Map<string, string>();
    for (const r of rules)
      if (r.selector.split(',').some((s) => s.trim() === `.${cls}`))
        for (const [k, v] of r.decls) raw.set(k, v);
    const resolve = (v: string): string =>
      v.replace(/var\((--[a-z0-9-]+)\)/g, (_, n: string) => resolve(raw.get(n) ?? ''));
    return new Map([...raw].map(([k, v]) => [k, resolve(v)]));
  };
  const cases: [string, () => Map<string, string>][] = [
    ...THEMES.map(([n, env]): [string, () => Map<string, string>] => [
      n,
      () => resolveTheme(rules, env as Env),
    ]),
    ['.lc-on-dark', () => scope('lc-on-dark')],
    ['.lc-on-light', () => scope('lc-on-light')],
  ];
  for (const [name, load] of cases) {
    const tokens = load();
    for (const [w, lc] of STATES) {
      it(`reads text-on at 4.5:1 and frame at 3:1 on the ${w} sheet, and aliases --lc-${lc} (${name})`, () => {
        const get = (token: string) => {
          const v = tokens.get(token);
          if (!v) throw new Error(`${token} is not defined in ${name}`);
          return v;
        };
        const sheet = hex(get(`--w-${w}-sheet`));
        expect(ratio(hex(get(`--w-${w}-on`)), sheet)).toBeGreaterThanOrEqual(4.5);
        expect(ratio(hex(get(`--w-${w}-frame`)), sheet)).toBeGreaterThanOrEqual(3);
        expect(get(`--lc-${lc}`)).toBe(get(`--w-${w}-frame`));
      });
    }
  }
});
