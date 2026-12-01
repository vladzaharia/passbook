import { KeyRound, type LucideIcon, UserPlus } from 'lucide-react';
import { ACTION_ICON } from './action-icons.ts';
import type { Tone } from './status.ts';

const a = (label: string, icon: LucideIcon, tone: Tone) => ({ label, icon, tone });

/** Kiosk hosts and guest codes; also the code replaced when a printed pass is claimed. */
export const KIOSK_HOST_ACTIONS = {
  'scan_host.create': a('Host added', UserPlus, 'success'),
  'scan_host.update': a('Host changed', ACTION_ICON.edit, 'info'),
  'print.claimed_rotate': a('Claimed pass code replaced', KeyRound, 'info'),
  'pass.guest_code_rotate': a('Guest code replaced', KeyRound, 'info'),
};
