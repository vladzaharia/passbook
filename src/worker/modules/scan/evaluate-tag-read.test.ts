import { describe, expect, it } from 'vitest';
import { tagReadOf } from './evaluate-tag.ts';

const env = {} as Parameters<typeof tagReadOf>[1];

describe('tagReadOf', () => {
  it('names a complete UID read', () => {
    expect(tagReadOf({ tech: 'a', source: 'native', uid: '04a1b2c3d4e5f6' }, env)).toEqual({
      uid: '04a1b2c3d4e5f6',
    });
  });

  it('treats an incomplete read as no read', () => {
    expect(
      tagReadOf({ tech: 'a', source: 'native', uid: '04a1b2c3d4e5f6', incomplete: true }, env),
    ).toBeNull();
  });
});
