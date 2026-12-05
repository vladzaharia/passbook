import type { StaffBadge } from './badge-api.ts';

type Onboarding = NonNullable<StaffBadge['onboarding']>;

export const onboarding = (o: Partial<Onboarding> = {}): Onboarding => ({
  state: 'invited',
  invitedAt: 1_800_000_000_000,
  inviteCount: 1,
  claimedAt: null,
  pinSetAt: null,
  wallet: { devices: 0, takeovers: 0, google: false },
  firstSignInAt: null,
  setupExpiresAt: 1_800_600_000_000,
  review: false,
  ...o,
});

export const staffBadge = (o: Partial<StaffBadge> = {}): StaffBadge => ({
  id: 'badge-1',
  staffId: 'staff-1',
  passId: 'pass-1',
  templateName: 'Crew badge',
  mode: 'live',
  createdByUserId: null,
  createdAt: 1_800_000_000_000,
  endedAt: null,
  endCause: null,
  onboarding: onboarding(),
  ...o,
});

export const CODE = 'K7MX-4P2R';
