import { describe, expect, it } from 'vitest';
import { needsPersonForRename, placeCtx, unsignedRenames } from './setup-renames.ts';
import type { GroupPlanRow, SetupCtx } from './types.ts';

const rename = (role: string, name: string, from: string): GroupPlanRow => ({
  role,
  name,
  from,
  action: 'rename',
});
const PLAN = [
  rename('platform_admin', 'passbook_platform_admins', 'wallet_admins'),
  rename('console', 'passbook_console', 'wallet_org_admins'),
  rename('users', 'passbook_users', 'wallet_users'),
];
const SIGNED = {
  OIDC_PLATFORM_ADMIN_GROUP: 'wallet_admins, passbook_platform_admins',
  OIDC_ADMIN_GROUP: 'wallet_org_admins,passbook_console',
  OIDC_USER_GROUP: 'wallet_users,passbook_users',
};

describe('unsignedRenames', () => {
  it('passes when both names are in the role variable', () => {
    expect(unsignedRenames(SIGNED, PLAN)).toEqual([]);
  });

  it('names each role missing the old or the new name', () => {
    const env = {
      ...SIGNED,
      OIDC_ADMIN_GROUP: 'wallet_org_admins',
      OIDC_USER_GROUP: 'passbook_users',
    };
    expect(unsignedRenames(env, PLAN)).toEqual(['console', 'users']);
  });

  it('fails a role with an unset variable and ignores rows that are not renames', () => {
    expect(unsignedRenames({}, [PLAN[0] as GroupPlanRow])).toEqual(['platform_admin']);
    expect(
      unsignedRenames({}, [{ role: 'users', name: 'passbook_users', action: 'create' }]),
    ).toEqual([]);
    expect(unsignedRenames({}, undefined)).toEqual([]);
  });
});

describe('placeCtx', () => {
  const ctx: SetupCtx = {
    ref: 'r',
    reason: 'setup',
    actor: { kind: 'key', id: 'k' },
    dryRun: false,
  };

  it('sends rename: true for a person and never for a key', () => {
    expect(placeCtx(ctx, true)).toMatchObject({ rename: true });
    expect('rename' in placeCtx(ctx, false)).toBe(false);
  });
});

describe('needsPersonForRename', () => {
  it('is true only when a rename is planned', () => {
    expect(needsPersonForRename(PLAN)).toBe(true);
    expect(needsPersonForRename([{ role: 'users', name: 'x', action: 'done' }])).toBe(false);
    expect(needsPersonForRename(undefined)).toBe(false);
  });
});
