import { describe, expect, it } from 'vitest';
import { initialsOf } from './live-initials.ts';

describe('initialsOf', () => {
  it.each([
    ['Anna', 'A.'],
    ['anna maria popescu', 'A. M.'],
    ['', ''],
    ['   ', ''],
    ['😀 Bob', '😀. B.'],
    [`${'x'.repeat(40)} ${'y'.repeat(40)}`, 'X. Y.'],
  ])('%s', (name, expected) => {
    expect(initialsOf(name)).toBe(expected);
  });
});
