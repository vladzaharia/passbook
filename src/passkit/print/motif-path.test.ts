import { describe, expect, it } from 'vitest';
import { scalePath } from './motif-path.ts';

describe('scalePath', () => {
  it('scales absolute and relative coordinates', () => {
    expect(scalePath('M10 20 L30 40 h5 v-5 z', 0.1)).toBe('M 1 2 L 3 4 h 0.5 v -0.5 z');
  });

  it('scales arc radii and end points but not the rotation or flags', () => {
    expect(scalePath('M50 6 A44 44 0 1 1 49.99 6 Z', 0.5)).toBe('M 25 3 A 22 22 0 1 1 24.995 3 Z');
  });

  it('repeats implicit arguments', () => {
    expect(scalePath('M0 0 L10 10 20 20', 2)).toBe('M 0 0 L 20 20 40 40');
  });
});
