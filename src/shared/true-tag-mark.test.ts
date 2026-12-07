import { describe, expect, it } from 'vitest';
import { trueTagMarked } from './true-tag-mark.ts';

describe('trueTagMarked', () => {
  it.each([
    ['no scan block', undefined, false],
    ['unset', {}, false],
    ['invalid', { acceptedCodes: ['nope'] }, false],
    ['empty', { acceptedCodes: [] }, false],
    ['TrueTag only', { acceptedCodes: ['secure-nfc'] }, true],
    ['Basic tag only', { acceptedCodes: ['basic-nfc'] }, false],
    ['both tags', { acceptedCodes: ['secure-nfc', 'basic-nfc'] }, false],
    ['TrueTag and LiveCode', { acceptedCodes: ['live', 'secure-nfc'] }, true],
  ] as const)('%s', (_, scan, marked) => {
    expect(trueTagMarked(scan as never)).toBe(marked);
  });
});
