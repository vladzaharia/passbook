import type { LucideIcon } from 'lucide-react';
import { ACTION_ICON } from './action-icons.ts';
import type { Tone } from './status.ts';

const a = (label: string, icon: LucideIcon, tone: Tone) => ({ label, icon, tone });

/** Bulk runs over every pass a filter matches, and a single device update. */
export const PASS_RUN_ACTIONS = {
  'pass.bulk_run': a('Bulk run started', ACTION_ICON.updateDevices, 'info'),
  'pass.refresh': a('Device update requested', ACTION_ICON.updateDevices, 'info'),
  'pass.rolling_enabled': a('LiveCode started', ACTION_ICON.updateDevices, 'info'),
  'quad.reset_started': a('QuadCodes reset', ACTION_ICON.updateDevices, 'info'),
  'quad.reset_finished': a('QuadCodes reset finished', ACTION_ICON.updateDevices, 'info'),
};
