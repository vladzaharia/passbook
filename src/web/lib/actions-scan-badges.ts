import { IdCard, KeyRound } from 'lucide-react';

/** Staff badge links and the personal badge PIN, changed by an org admin. */
export const SCAN_BADGE_ACTIONS = {
  'scan_staff.badge_link': { label: 'Pass linked as staff badge', icon: IdCard, tone: 'warning' },
  'scan_staff.badge_unlink': { label: 'Staff badge unlinked', icon: IdCard, tone: 'info' },
  'scan_staff.badge_pin_reset': { label: 'Badge PIN reset', icon: KeyRound, tone: 'warning' },
} as const;
