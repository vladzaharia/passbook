import { describe, expect, it } from 'vitest';
import { CreatePlatformInvitationSchema } from './platform-invitations.ts';

const base = { email: 'a@example.test', groups: [] as string[] };

describe('CreatePlatformInvitationSchema personal', () => {
  it('defaults to false', () => {
    expect(CreatePlatformInvitationSchema.parse({ ...base, developer: true }).personal).toBe(false);
  });

  it('is accepted with developer', () => {
    const r = CreatePlatformInvitationSchema.safeParse({
      ...base,
      developer: true,
      personal: true,
    });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.personal).toBe(true);
  });

  it('is refused without developer, even beside a group', () => {
    const r = CreatePlatformInvitationSchema.safeParse({
      ...base,
      groups: ['staff'],
      personal: true,
    });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.path).toEqual(['personal']);
  });
});
