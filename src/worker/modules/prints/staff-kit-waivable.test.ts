import { describe, expect, it } from 'vitest';
import { ACCESS_WAIVABLE } from '../scan/access.ts';
import { PRINT_WAIVABLE } from './staff-kit-waivable.ts';

describe('the printed override list', () => {
  it('matches what the door waives', () => {
    expect([...PRINT_WAIVABLE].sort()).toEqual([...ACCESS_WAIVABLE].sort());
  });
});
