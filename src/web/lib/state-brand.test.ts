import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { hexToOklch, STATE_FRAMES, type StateName, stateClashesWithBrand } from './state-brand';

const STATES = Object.keys(STATE_FRAMES.dark) as StateName[];

const BRANDS: Array<[string, string, StateName[]]> = [
  ['blue 700', '#1d4ed8', ['neu', 'dec']],
  ['blue 600', '#2563eb', ['neu']],
  ['sky 500', '#0ea5e9', ['neu']],
  ['green 600', '#16a34a', ['ok']],
  ['green 500', '#22c55e', ['ok']],
  ['red 600', '#dc2626', ['warn', 'bad']],
  ['red 500', '#ef4444', ['bad']],
  ['amber 500', '#f59e0b', ['warn']],
  ['grey 500', '#6b7280', ['off']],
  ['emerald 500', '#10b981', ['ok']],
  ['cyan 600', '#0891b2', ['neu']],
  ['purple 600', '#7c3aed', []],
];

describe('stateClashesWithBrand', () => {
  for (const [name, hex, clashing] of BRANDS) {
    it(`${name} ${hex} clashes with ${clashing.join(',') || 'nothing'}`, () => {
      const got = STATES.filter((s) => stateClashesWithBrand(hex, s));
      expect(got).toEqual(clashing);
    });
  }

  it('teal is allowed to clash (dropping the accent is the safe outcome), recorded here', () => {
    expect(STATES.filter((s) => stateClashesWithBrand('#0d9488', s))).toEqual([]);
    expect(STATES.filter((s) => stateClashesWithBrand('#14b8a6', s))).toEqual([]);
  });

  it('invalid or empty input clashes with every state', () => {
    for (const bad of ['', 'blue', '#12', '#12345', '#ggg', 'rgb(0,0,0)']) {
      for (const s of STATES) expect(stateClashesWithBrand(bad, s)).toBe(true);
    }
  });

  it('accepts #rgb, uppercase, #rrggbbaa and a missing #', () => {
    for (const s of STATES) {
      const base = stateClashesWithBrand('#2563eb', s);
      expect(stateClashesWithBrand('#2563EB', s)).toBe(base);
      expect(stateClashesWithBrand('2563eb', s)).toBe(base);
      expect(stateClashesWithBrand('#2563eb80', s)).toBe(base);
    }
    expect(stateClashesWithBrand('#00f', 'neu')).toBe(stateClashesWithBrand('#0000ff', 'neu'));
    expect(stateClashesWithBrand('#0f0', 'ok')).toBe(true);
  });

  it('wraps hue around 0/360', () => {
    const h = hexToOklch('#ff0050')?.h ?? 0;
    expect(h).toBeGreaterThan(0);
    expect(stateClashesWithBrand('#ff0033', 'bad')).toBe(true);
    // magenta at ~350 deg and red at ~25 deg are 35 apart across the wrap: no clash with bad
    expect(stateClashesWithBrand('#e11d8a', 'bad')).toBe(false);
  });

  it('greys and black/white clash only with off', () => {
    for (const hex of ['#000000', '#ffffff', '#808080', '#9ca3af']) {
      expect(
        STATES.filter((s) => stateClashesWithBrand(hex, s)),
        hex,
      ).toEqual(hex === '#000000' ? [] : hex === '#ffffff' ? [] : ['off']);
    }
  });

  it('a strongly chromatic brand never clashes with off, and a grey never clashes with a colour', () => {
    expect(stateClashesWithBrand('#2563eb', 'off')).toBe(false);
    expect(stateClashesWithBrand('#6b7280', 'neu')).toBe(false);
  });
});

describe('hexToOklch', () => {
  const near = (hex: string, l: number, h: number) => {
    const c = hexToOklch(hex);
    expect(c?.l).toBeCloseTo(l, 2);
    expect(c?.h).toBeCloseTo(h, 0);
  };
  it('red', () => near('#ff0000', 0.628, 29.2));
  it('green', () => near('#00ff00', 0.866, 142.5));
  it('blue', () => near('#0000ff', 0.452, 264.1));
  it('white and black', () => {
    expect(hexToOklch('#fff')?.l).toBeCloseTo(1, 2);
    expect(hexToOklch('#000')?.l).toBeCloseTo(0, 2);
    expect(hexToOklch('#fff')?.c).toBeLessThan(0.01);
  });
});

describe('STATE_FRAMES matches state-tokens.css', () => {
  const css = readFileSync(join(import.meta.dirname, '../styles/state-tokens.css'), 'utf8');
  const blockOf = (selector: string): string => {
    const start = css.indexOf(selector);
    expect(start).toBeGreaterThanOrEqual(0);
    return css.slice(start, css.indexOf('}', start));
  };
  const frames = (block: string): Record<string, string> =>
    Object.fromEntries(
      [...block.matchAll(/--w-(\w+)-frame:\s*(#[0-9a-f]{6})/gi)].map((m) => [
        m[1],
        (m[2] as string).toLowerCase(),
      ]),
    );

  it('dark', () => {
    expect(frames(blockOf(':root,\n[data-theme="dark"]'))).toEqual(STATE_FRAMES.dark);
  });
  it('light', () => {
    expect(frames(blockOf('[data-theme="light"],\n.lc-on-light'))).toEqual(STATE_FRAMES.light);
  });
  it('light under prefers-color-scheme', () => {
    expect(frames(blockOf(':root:not([data-theme="dark"])'))).toEqual(STATE_FRAMES.light);
  });
});
