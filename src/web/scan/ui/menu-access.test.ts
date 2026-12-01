import { describe, expect, it } from 'vitest';
import { MANAGE_HREF, MANAGE_SIGN_IN_HREF, menuAccess } from './menu-access.ts';

describe('menuAccess', () => {
  it.each([
    ['admin principal', { principal: 'admin' as const }, true, true, MANAGE_HREF],
    [
      'manager PIN',
      { principal: 'scanner' as const, staffRole: 'manager' as const },
      true,
      false,
      MANAGE_SIGN_IN_HREF,
    ],
    [
      'manager PIN with a Polaris ID session',
      { principal: 'scanner' as const, staffRole: 'manager' as const, hasPolarisSession: true },
      true,
      true,
      MANAGE_HREF,
    ],
    ['desk PIN', { principal: 'scanner' as const, staffRole: 'desk' as const }, false, false, null],
    ['door PIN', { principal: 'scanner' as const, staffRole: 'door' as const }, false, false, null],
    [
      'door PIN with a Polaris ID session',
      { principal: 'scanner' as const, staffRole: 'door' as const, hasPolarisSession: true },
      false,
      true,
      null,
    ],
    ['no staff', { principal: 'scanner' as const, staffRole: null }, false, false, null],
  ])('%s', (_name, input, manage, polarisSignOut, href) => {
    const access = menuAccess(input);
    expect(access.manage).toBe(manage);
    expect(access.polarisSignOut).toBe(polarisSignOut);
    if (href) expect(access.manageHref).toBe(href);
  });
});
