import { Check, LogOut, type LucideIcon, Undo2, X } from 'lucide-react';
import type { Tone } from './status.ts';

const a = (label: string, icon: LucideIcon, tone: Tone) => ({ label, icon, tone });

/** What one device did to another in its scanning session. */
export const SCAN_REACH_ACTIONS = {
  'scan.undo.remote': a('Scan undone from another device', Undo2, 'warning'),
  'scan.device.sign_out': a('Device signed out', LogOut, 'warning'),
  'scan.staff_binding.ended': a('Staff sign-in ended', LogOut, 'warning'),
  'scan.help.approved': a('Help request approved', Check, 'success'),
  'scan.help.denied': a('Help request denied', X, 'warning'),
  'scan.help.handled': a('Help request handled', Check, 'success'),
  'scan.help.withdrawn': a('Help approval withdrawn', X, 'warning'),
  'scan.help.cancelled': a('Help request cancelled', X, 'warning'),
  'scanner.sign_in_owner_refused': a('Sign-in refused: owner', X, 'warning'),
  'scanner.sign_in_role_refused': a('Sign-in refused: role', X, 'warning'),
};
