import type { LucideIcon } from 'lucide-react';
import { Pause, Undo2 } from 'lucide-react';
import { ACTION_ICON as I } from './action-icons.ts';
import type { Tone } from './status.ts';

const a = (label: string, icon: LucideIcon, tone: Tone) => ({ label, icon, tone });

/** Plan changes, overage caps and closing billing, recorded by the billing module. */
export const BILLING_ACTIONS = {
  'org.billing_close': a('Billing closed', Pause, 'warning'),
  'org.billing_cap_set': a('Overage cap changed', I.edit, 'info'),
  'org.billing_plan_change': a('Plan changed', I.edit, 'info'),
  'org.billing_plan_undo': a('Plan change undone', Undo2, 'info'),
  'org.billing_scheduled_change_removed': a('Scheduled plan change removed', Undo2, 'info'),
};
