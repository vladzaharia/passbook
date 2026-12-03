import { describe, expect, it } from 'vitest';
import type { PassJson } from '../../types.ts';
import { passFieldFormats } from './field-formats.ts';

describe('passFieldFormats', () => {
  it('keeps prototype-named field keys as own data', () => {
    const pass = {
      generic: {
        primaryFields: [
          { key: '__proto__', dateStyle: 'short' },
          { key: 'constructor', dateStyle: 'long' },
        ],
      },
    } as unknown as PassJson;
    const out = passFieldFormats(pass);
    expect(Object.keys(out).sort()).toEqual(['__proto__', 'constructor']);
    expect(({} as Record<string, unknown>).dateStyle).toBeUndefined();
  });
});
