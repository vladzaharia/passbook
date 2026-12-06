import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { STATE_FRAMES, type StateName, stateClashesWithBrand } from './state-brand';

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
  ['purple 600', '#7c3aed', []],
];

describe('stateClashesWithBrand', () => {
  for (const [name, hex, clashing] of BRANDS) {
    it(`${name} ${hex} clashes with ${clashing.join(',') || 'nothing'}`, () => {
      const got = STATES.filter((s) => stateClashesWithBrand(hex, s));
      expect(got).toEqual(clashing);
    });
  }

  it('rejects a malformed colour', () => {
    expect(() => stateClashesWithBrand('blue', 'neu')).toThrow();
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
