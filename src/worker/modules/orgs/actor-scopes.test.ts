import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import type { ApiScopeSchema } from '../../../shared/contracts/common.ts';
import { NARROW_SCOPES, scopeCapability } from '../../platform/api-scopes.ts';
import { ROLE_GRANTS } from '../../platform/org-role-grants.ts';
import { rolesWithinScopes } from './actor.ts';

type ApiScope = z.infer<typeof ApiScopeSchema>;

describe('rolesWithinScopes', () => {
  it('allows a role whose capabilities the scopes cover', () => {
    expect(
      rolesWithinScopes(['org:read', 'templates:read', 'templates:write'], ['template_author']),
    ).toBe(true);
    expect(rolesWithinScopes([], [])).toBe(true);
  });
  it('refuses a role that holds more than the scopes', () => {
    expect(rolesWithinScopes(['passes:read'], ['pass_operator'])).toBe(false);
  });
  it('does not let a narrow scope stand in for the broad capability it maps to', () => {
    const rest = (Object.keys(scopeCapability) as ApiScope[]).filter(
      (s) =>
        !NARROW_SCOPES.includes(s) &&
        s !== 'passes:read' &&
        ROLE_GRANTS.read_only.includes(scopeCapability[s]),
    );
    expect(rolesWithinScopes([...rest, 'passes:read'], ['read_only'])).toBe(true);
    expect(rolesWithinScopes([...rest, 'data-requests:read'], ['read_only'])).toBe(false);
    expect(rolesWithinScopes([...rest, 'nfc:read'], ['read_only'])).toBe(false);
  });
});
