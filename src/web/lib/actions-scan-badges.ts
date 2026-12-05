import { IdCard, KeyRound, ShieldAlert } from 'lucide-react';

/** Staff badge links and the personal badge PIN, changed by an org admin. */
export const SCAN_BADGE_ACTIONS = {
  'scan_staff.badge_link': { label: 'Pass linked as staff badge', icon: IdCard, tone: 'warning' },
  'scan_staff.badge_unlink': { label: 'Staff badge unlinked', icon: IdCard, tone: 'info' },
  'scan_staff.badge_pin_reset': { label: 'Badge PIN reset', icon: KeyRound, tone: 'warning' },
  'scan_staff.badge_pin_set': { label: 'Badge PIN set', icon: KeyRound, tone: 'info' },
  'scan_staff.badge_setup_code': {
    label: 'Badge setup code made',
    icon: KeyRound,
    tone: 'warning',
  },
  'scan.badge_sign_in_refused': {
    label: 'Badge sign-in refused',
    icon: ShieldAlert,
    tone: 'warning',
  },
  'scan.badge_step_up_refused': {
    label: 'Badge step-up refused',
    icon: ShieldAlert,
    tone: 'warning',
  },
  'scan.approval.disowned': {
    label: 'Approval reported as not theirs',
    icon: ShieldAlert,
    tone: 'warning',
  },
} as const;
