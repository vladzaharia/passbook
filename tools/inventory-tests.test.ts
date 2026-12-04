import { describe, expect, it } from 'vitest';
import { INVENTORY_TESTS, missingInventoryTests } from './inventory-tests.ts';

describe('inventory-tests', () => {
  it('lists only files that exist, each once', () => {
    expect(missingInventoryTests()).toEqual([]);
    expect(new Set(INVENTORY_TESTS).size).toBe(INVENTORY_TESTS.length);
  });

  it('reports a file that is gone', () => {
    expect(missingInventoryTests(['tools/no-such-file.test.ts'])).toEqual([
      'tools/no-such-file.test.ts',
    ]);
  });
});
