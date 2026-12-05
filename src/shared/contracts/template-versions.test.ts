import { describe, expect, it } from 'vitest';
import { SaveVersionSchema } from './template-versions.ts';

const nested = (levels: number): unknown => {
  let v: unknown = 'leaf';
  for (let i = 1; i < levels; i += 1) v = { a: v };
  return v;
};

describe('SaveVersionSchema depth', () => {
  it('accepts a pass and manifest at the depth limit', () => {
    const body = { passJson: { x: nested(31) }, manifest: { x: nested(31) } };
    expect(SaveVersionSchema.safeParse(body).success).toBe(true);
  });

  it('refuses a pass or a manifest nested deeper', () => {
    expect(SaveVersionSchema.safeParse({ passJson: { x: nested(40) }, manifest: {} }).success).toBe(
      false,
    );
    expect(SaveVersionSchema.safeParse({ passJson: {}, manifest: { x: nested(40) } }).success).toBe(
      false,
    );
  });
});
