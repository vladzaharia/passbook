import { describe, expect, it } from 'vitest';
import { menuAccess } from './menu-access.ts';

describe('menuAccess', () => {
  it.each([
    ['admin principal', { principal: 'admin' as const }, true, true],
    ['manager PIN', { principal: 'scanner' as const, staffRole: 'manager' as const }, true, false],
    ['desk PIN', { principal: 'scanner' as const, staffRole: 'desk' as const }, false, false],
    ['door PIN', { principal: 'scanner' as const, staffRole: 'door' as const }, false, false],
    ['no staff', { principal: 'scanner' as const, staffRole: null }, false, false],
  ])('%s', (_name, input, manage, polarisSignOut) => {
    expect(menuAccess(input)).toEqual({ manage, polarisSignOut });
  });
});
