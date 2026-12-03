import { describe, expect, it } from 'vitest';
import { contentHashOf } from './build-hash.ts';
import type { PassJson } from './types.ts';

describe('contentHashOf depth', () => {
  it('refuses input nested past the cap', () => {
    let deep: unknown = 1;
    for (let i = 0; i < 40; i++) deep = { a: deep };
    expect(() => contentHashOf(deep as PassJson, {})).toThrow(/nested deeper/);
    expect(() => contentHashOf(deep as PassJson, {})).toThrow(
      expect.objectContaining({ code: 'INVALID_PASS' }),
    );
  });

  it('hashes ordinary input', async () => {
    expect(await contentHashOf({ a: { b: [1] } } as unknown as PassJson, {})).toMatch(
      /^[0-9a-f]{64}$/,
    );
  });
});
