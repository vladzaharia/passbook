import { describe, expect, it } from 'vitest';
import { rolesWithinScopes } from './actor.ts';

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
});
