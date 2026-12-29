import type { ProfileSharingItem } from '@/shared/contracts/profile-sharing-inbox.ts';

const states: Record<ProfileSharingItem['state'], string> = {
  upcoming: 'At first scan',
  pending: 'Needs a decision',
  approved: 'Allowed',
  declined: 'Declined',
  withdrawn: 'Withdrawn',
  used: 'Used',
  expired: 'Expired',
};
export function stateLabel(item: ProfileSharingItem, state: ProfileSharingItem['state']) {
  if (state === 'upcoming' && item.askAt === 'first_scan') return states.upcoming;
  const when = item.askAt === 'when_added' ? 'When added' : 'First scan';
  const status =
    state === 'used' && item.policy.purpose === 'visit_receipt' ? 'Captured once' : states[state];
  return `${when} · ${status}`;
}
