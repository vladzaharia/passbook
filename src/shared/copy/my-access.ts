import type { MyAccess } from '../contracts/me-access.ts';

type Via = MyAccess['orgs'][number]['via']['kind'];
type StaffVia = NonNullable<MyAccess['orgs'][number]['staff']>['via'];

/** The first words of an organization row's "how" line, then the date's verb when there is one. */
export const ORG_VIA_LABELS: Record<Via, { label: string; dated: string }> = {
  invitation: { label: 'Invited', dated: 'Joined' },
  personal: { label: 'Personal organization', dated: 'Created' },
  sponsor: { label: 'Sponsored developer', dated: 'Joined' },
  staff: { label: 'Staff link', dated: 'Joined' },
};

export const STAFF_VIA_LABELS: Record<StaffVia, string> = {
  link: 'Staff link',
  badge: 'Staff badge',
};

export const MY_ACCESS_EMPTY = 'No access yet.';

export const accessCountLabel = (n: number): string => `${n} access ${n === 1 ? 'item' : 'items'}`;
