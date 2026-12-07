import { describe, expect, it } from 'vitest';
import { readPill, withPill } from './brand-marks-pill.ts';

describe('foils.json pill', () => {
  it('throws a clear error when pill is missing or partial', () => {
    expect(() => readPill({})).toThrow(/no "pill"/);
    expect(() => readPill({ pill: { light: '#ECEEFB', dark: '' } })).toThrow(/no "pill"/);
  });

  it('sets the one pill on both themes', () => {
    const pill = readPill({ pill: { light: '#ECEEFB', dark: '#1A1F38' } });
    const f = withPill({ light: { a: 1 }, dark: { a: 2 } }, pill);
    expect([f.light.pillBg, f.dark.pillBg]).toEqual(['#ECEEFB', '#1A1F38']);
  });
});
