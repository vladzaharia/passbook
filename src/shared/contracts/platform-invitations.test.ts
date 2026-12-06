import { describe, expect, it } from 'vitest';
import {
  CreatePlatformInvitationSchema,
  PlatformInvitationListQuerySchema,
} from './platform-invitations.ts';

const base = { email: 'a@example.test', groups: [] as string[] };
const existing = {
  mode: 'existing',
  orgId: '0190a5a8-7d2e-7a4b-9c3d-123456789abc',
  roles: ['read_only'],
} as const;
const created = { mode: 'new', name: 'Rain City Fit', slug: 'rain-city-fit' } as const;

describe('CreatePlatformInvitationSchema personal', () => {
  it('defaults to off', () => {
    expect(CreatePlatformInvitationSchema.parse({ ...base, developer: true }).personal).toBe(false);
    expect(CreatePlatformInvitationSchema.parse({ ...base, org: existing }).personal).toBe(false);
  });

  it('is valid on its own', () => {
    const r = CreatePlatformInvitationSchema.safeParse({ ...base, personal: true });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.personal).toBe(true);
  });

  it('is accepted with an org instead of developer', () => {
    const r = CreatePlatformInvitationSchema.safeParse({ ...base, org: created, personal: true });
    expect(r.success).toBe(true);
  });
});

describe('CreatePlatformInvitationSchema grants', () => {
  it('needs something to grant', () => {
    const r = CreatePlatformInvitationSchema.safeParse(base);
    expect(r.success).toBe(false);
  });

  it('refuses support alone and takes support with developer or an org', () => {
    expect(CreatePlatformInvitationSchema.safeParse({ ...base, support: true }).success).toBe(
      false,
    );
    expect(
      CreatePlatformInvitationSchema.safeParse({ ...base, developer: true, support: true }).success,
    ).toBe(true);
    expect(CreatePlatformInvitationSchema.safeParse({ ...base, org: created }).success).toBe(true);
  });

  it('takes a trimmed name of at most 100 characters', () => {
    expect(
      CreatePlatformInvitationSchema.safeParse({
        ...base,
        developer: true,
        support: true,
        name: 'x'.repeat(101),
      }).success,
    ).toBe(false);
    expect(
      CreatePlatformInvitationSchema.safeParse({
        ...base,
        developer: true,
        support: true,
        name: 'Ada',
      }).success,
    ).toBe(true);
  });
});

describe('PlatformInvitationOrgInput', () => {
  it('takes an existing org with roles and refuses no roles', () => {
    expect(CreatePlatformInvitationSchema.safeParse({ ...base, org: existing }).success).toBe(true);
    expect(
      CreatePlatformInvitationSchema.safeParse({ ...base, org: { ...existing, roles: [] } })
        .success,
    ).toBe(false);
  });

  it('takes Staff without roles, roles omitted or empty, and refuses neither', () => {
    const staffOnly = { ...existing, staff: true };
    const { roles: _roles, ...omitted } = staffOnly;
    for (const org of [omitted, { ...staffOnly, roles: [] }])
      expect(CreatePlatformInvitationSchema.safeParse({ ...base, org }).success).toBe(true);
    expect(
      CreatePlatformInvitationSchema.safeParse({ ...base, org: omitted }).success &&
        CreatePlatformInvitationSchema.parse({ ...base, org: omitted }).orgs[0],
    ).toMatchObject({ roles: [], staff: true });
    const { roles: _r2, ...bare } = existing;
    expect(CreatePlatformInvitationSchema.safeParse({ ...base, org: bare }).success).toBe(false);
  });

  it('a new org takes no roles: it always gets an admin, so it is never Staff-only', () => {
    expect(
      CreatePlatformInvitationSchema.safeParse({ ...base, org: { ...created, roles: [] } }).success,
    ).toBe(false);
  });

  it('refuses a bad slug and fields of the other mode', () => {
    expect(
      CreatePlatformInvitationSchema.safeParse({ ...base, org: { ...created, slug: 'Bad Slug' } })
        .success,
    ).toBe(false);
    expect(
      CreatePlatformInvitationSchema.safeParse({
        ...base,
        org: { ...created, roles: ['read_only'] },
      }).success,
    ).toBe(false);
    expect(
      CreatePlatformInvitationSchema.safeParse({ ...base, org: { ...existing, slug: 'x-y' } })
        .success,
    ).toBe(false);
  });
});

describe('PlatformInvitationListQuerySchema', () => {
  it('takes an optional state', () => {
    expect(PlatformInvitationListQuerySchema.parse({}).state).toBeUndefined();
    expect(PlatformInvitationListQuerySchema.parse({ state: 'pending' }).state).toBe('pending');
    expect(PlatformInvitationListQuerySchema.safeParse({ state: 'gone' }).success).toBe(false);
  });
});
