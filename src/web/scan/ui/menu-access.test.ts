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

describe('Add scanner gating', () => {
  const workspace = { orgId: 'org-1', sessionId: 'sess-1' };
  const pair = '/admin/o/org-1/scanning/sessions/sess-1?pair=1';
  const manager = { principal: 'scanner' as const, staffRole: 'manager' as const };
  it('opens the session pairing sheet for an admin with the grant', () => {
    const access = menuAccess({ principal: 'admin', workspace, manageGrant: true });
    expect(access.addScanner).toBe(true);
    expect(access.addScannerHref).toBe(pair);
  });
  it('shows for a manager with a Polaris ID session, a workspace and the grant', () => {
    expect(
      menuAccess({ ...manager, hasPolarisSession: true, workspace, manageGrant: true }).addScanner,
    ).toBe(true);
  });
  it.each([
    ['manager without a session', { ...manager, workspace, manageGrant: true }],
    ['manager without a workspace', { ...manager, hasPolarisSession: true, manageGrant: true }],
    ['manager without the grant', { ...manager, hasPolarisSession: true, workspace }],
    ['admin without a workspace', { principal: 'admin' as const, manageGrant: true }],
    ['admin without the grant', { principal: 'admin' as const, workspace }],
    [
      'scanner principal without staff',
      { principal: 'scanner' as const, hasPolarisSession: true, workspace, manageGrant: true },
    ],
  ])('is hidden for %s', (_name, input) => {
    expect(menuAccess(input).addScanner).toBe(false);
  });
});
