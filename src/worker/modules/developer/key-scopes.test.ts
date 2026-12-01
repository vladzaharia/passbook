import { describe, expect, it } from 'vitest';
import { KEY_SCOPES, TRY_REQUIRED_SCOPES } from './key-scopes.ts';

describe('sandbox key scopes', () => {
  it('leave out billing:write', () => {
    expect(KEY_SCOPES).not.toContain('billing:write');
  });

  it('a try token does not need the billing scopes, so keys made before them still qualify', () => {
    expect(TRY_REQUIRED_SCOPES).not.toContain('billing:read');
    expect(TRY_REQUIRED_SCOPES).not.toContain('billing:write');
  });
});
