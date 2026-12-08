import { describe, expect, it } from 'vitest';
import { MINTABLE_SCOPES } from '../../shared/contracts/api-keys.ts';
import { SANDBOX_KEY_SCOPES } from '../../shared/contracts/developer-home.ts';
import {
  adminPresets,
  fullAccess,
  holdableScopes,
  KEY_PRESETS,
  MINTABLE_SCOPE_CAPABILITY,
} from '../../shared/developers-keys.ts';
import { CHILD_NEVER, delegableScopes } from '../modules/api-keys/access.ts';
import { assertLiveOnlyScopes } from '../modules/api-keys/scope-modes.ts';
import {
  isPlatformScope,
  ROLE_PRESETS,
  scopeCapability,
  scopeExercises,
  type TenantScope,
} from './api-scopes.ts';
import { ROLE_GRANTS } from './org-role-grants.ts';

describe('the admin key presets', () => {
  it('map each mintable scope to the capability the Worker checks', () => {
    for (const s of MINTABLE_SCOPES.filter((scope) => !isPlatformScope(scope)))
      expect(MINTABLE_SCOPE_CAPABILITY[s as keyof typeof MINTABLE_SCOPE_CAPABILITY]).toBe(
        scopeCapability[s as TenantScope],
      );
  });

  it('are offered only for scopes the role may delegate', () => {
    for (const role of Object.keys(ROLE_GRANTS) as (keyof typeof ROLE_GRANTS)[]) {
      const delegable = delegableScopes({ kind: 'session', roles: [role] } as never);
      for (const mode of ['live', 'test'] as const) {
        const held = holdableScopes('personal', ROLE_GRANTS[role], mode);
        for (const p of adminPresets(held, mode))
          for (const s of p.scopes) expect(delegable).toContain(s);
      }
    }
  });

  it('hide what a narrow role cannot hold', () => {
    const ids = (role: keyof typeof ROLE_GRANTS) =>
      adminPresets(holdableScopes('personal', ROLE_GRANTS[role])).map((p) => p.id);
    expect(ids('read_only')).toEqual(['read', 'audit']);
    expect(ids('integration_admin')).toEqual(['webhooks', 'integrations']);
    expect(ids('template_author')).toEqual(['templates']);
    expect(ids('template_reviewer')).toEqual([]);
    expect(ids('pass_operator')).toContain('issue');
    expect(ids('pass_operator')).not.toContain('webhooks');
    expect(ids('org_admin')).toContain('full');
  });
});

describe('the screen art write scope', () => {
  const scope = 'screen-art:write';

  it('is mintable and offered only when ticked, on a Live key', () => {
    expect(MINTABLE_SCOPES).toContain(scope);
    expect(holdableScopes('service', null, 'live')).toContain(scope);
    expect(holdableScopes('service', null, 'test')).not.toContain(scope);
  });

  it('is in no preset, no sandbox key and not in Full access', () => {
    expect(fullAccess('live').scopes).not.toContain(scope);
    expect(fullAccess('test').scopes).not.toContain(scope);
    expect(SANDBOX_KEY_SCOPES).not.toContain(scope);
    for (const preset of KEY_PRESETS)
      expect(preset.scopes as readonly string[]).not.toContain(scope);
    for (const scopes of Object.values(ROLE_PRESETS)) expect(scopes).not.toContain(scope);
  });

  it('is not inherited by a child key and gives scanning:write nothing', () => {
    expect(CHILD_NEVER).toContain(scope);
    expect(scopeExercises(scope, 'scanning:manage')).toBe(false);
    expect(scopeExercises('scanning:write', 'scanning:manage')).toBe(true);
  });

  it('cannot be minted on a Test key', () => {
    expect(() => assertLiveOnlyScopes([scope], 'test')).toThrow();
    expect(() => assertLiveOnlyScopes([scope], 'live')).not.toThrow();
  });
});
