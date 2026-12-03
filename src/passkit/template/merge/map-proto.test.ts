import { describe, expect, it } from 'vitest';
import type { Json } from '../../types.ts';
import { mergeManifest } from './manifest.ts';
import { mapOf } from './map.ts';
import type { Cx } from './types.ts';

const cx = {
  twoWay: true,
  picks: {},
  conflicts: [],
  changes: [],
  restore: new Set(),
} as unknown as Cx;
const parse = (s: string) => JSON.parse(s) as Json;

describe('mapOf with prototype-named keys', () => {
  it('keeps __proto__, constructor and toString as own data keys', () => {
    const doc = parse('{"__proto__":{"x":1},"constructor":2,"toString":3,"a":4}');
    const out = mapOf()(cx, [], undefined, doc, doc) as Record<string, Json>;
    expect(Object.keys(out).sort()).toEqual(['__proto__', 'a', 'constructor', 'toString']);
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).x).toBeUndefined();
    expect(out.constructor).toBe(2);
    expect(out.toString).toBe(3);
  });

  it('does not pick Object.prototype members as rules', () => {
    const doc = parse('{"constructor":{"k":1}}');
    expect(mapOf({})(cx, [], undefined, doc, doc)).toEqual(doc);
  });
});

describe('mergeManifest with prototype-named keys', () => {
  it('treats __proto__, constructor and toString as plain keys', () => {
    const doc = parse('{"__proto__":{"x":1},"constructor":2,"toString":3}');
    const out = mergeManifest(cx, undefined, doc, doc) as Record<string, Json>;
    expect(out.constructor).toBe(2);
    expect(out.toString).toBe(3);
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });
});
