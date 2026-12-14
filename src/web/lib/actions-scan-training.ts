import { GraduationCap } from 'lucide-react';

/** Staff training sign-offs and resets, changed by an org admin. */
export const SCAN_TRAINING_ACTIONS = {
  'scan_staff.training_signoff': { label: 'Staff signed off', icon: GraduationCap, tone: 'info' },
  'scan_staff.training_signoff_undo': {
    label: 'Staff sign-off undone',
    icon: GraduationCap,
    tone: 'info',
  },
  'scanning.training_setup_saved': {
    label: 'Staff training setup saved',
    icon: GraduationCap,
    tone: 'info',
  },
  'scan_staff.training_reset': { label: 'Staff practice reset', icon: GraduationCap, tone: 'info' },
} as const;
