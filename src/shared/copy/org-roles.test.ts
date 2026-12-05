import { describe, expect, it } from 'vitest';
import { idpRoleNotice } from './org-roles.ts';

describe('idpRoleNotice', () => {
  it('reads right for one, two and three roles', () => {
    const all = ['org_admin', 'manager', 'billing'] as const;
    expect(idpRoleNotice(['manager'], all)).toBe('Manager also adds them to a Polaris ID group.');
    expect(idpRoleNotice(['manager', 'billing'], all)).toBe(
      'Manager and Billing also add them to a Polaris ID group.',
    );
    expect(idpRoleNotice(['org_admin', 'manager', 'billing'], all)).toBe(
      'Admin, Manager and Billing also add them to a Polaris ID group.',
    );
  });

  it('is null when no role has a rule or the server sent none', () => {
    expect(idpRoleNotice(['manager'], ['billing'])).toBeNull();
    expect(idpRoleNotice(['manager'], undefined)).toBeNull();
  });
});
