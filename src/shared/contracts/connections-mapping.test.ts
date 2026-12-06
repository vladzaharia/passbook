import { describe, expect, it } from 'vitest';
import { MAPPING_MAX_ENTRIES, MappingSchema } from './connections-mapping.ts';

const entries = (n: number) =>
  Object.fromEntries(Array.from({ length: n }, (_, i) => [`f${i}`, { from: `c${i}` }]));

describe('MappingSchema', () => {
  it('accepts up to the entry cap and refuses more', () => {
    expect(MappingSchema.safeParse(entries(MAPPING_MAX_ENTRIES)).success).toBe(true);
    expect(MappingSchema.safeParse(entries(MAPPING_MAX_ENTRIES + 1)).success).toBe(false);
  });
});
