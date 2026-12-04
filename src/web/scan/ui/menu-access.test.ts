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

describe('addScannerHref', () => {
  const workspace = { orgId: 'org-1', sessionId: 'sess-1' };
  const pair = '/admin/o/org-1/scanning/sessions/sess-1?pair=1';
  it('opens the session pairing sheet for an admin', () => {
    expect(menuAccess({ principal: 'admin', workspace }).addScannerHref).toBe(pair);
  });
  it('signs a manager PIN holder in first', () => {
    const href = menuAccess({
      principal: 'scanner',
      staffRole: 'manager',
      workspace,
    }).addScannerHref;
    expect(href).toBe(`/login?next=${encodeURIComponent(pair)}`);
  });
  it('goes to the sessions list without a workspace session', () => {
    expect(menuAccess({ principal: 'admin' }).addScannerHref).toBe('/admin/scanning?tab=sessions');
    expect(menuAccess({ principal: 'admin', workspace: null }).addScannerHref).toBe(
      '/admin/scanning?tab=sessions',
    );
  });
});
