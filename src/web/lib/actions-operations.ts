import { Ban, type LucideIcon, Pencil, RotateCcw } from 'lucide-react';
import type { Tone } from './status.ts';

const a = (label: string, icon: LucideIcon, tone: Tone) => ({ label, icon, tone });

/** Stop and Retry on a long-running action (an operation); the words match the tray and the panel. */
export const OPERATION_ACTIONS = {
  'operation.cancelled': a('Stopped an action', Ban, 'warning'),
  'operation.retried': a('Retried an action', RotateCcw, 'info'),
  'org.billing_plan_set': a('Plan changed', Pencil, 'info'),
  'org.billing_overlay_accept': a('Custom plan accepted', Pencil, 'info'),
  'org.billing_purchase': a('Add-on bought', Pencil, 'info'),
  'org.billing_purchase_remove': a('Add-on removed', Ban, 'warning'),
  'org.billing_event_pass': a('Event pass bought', Pencil, 'info'),
  'org.billing_event_pass_start': a('Event pass started', Pencil, 'info'),
  'org.billing_plan_change': a('Plan change scheduled', Pencil, 'info'),
  'org.billing_plan_undo': a('Plan change undone', RotateCcw, 'info'),
  'org.billing_scheduled_change_removed': a('Scheduled change removed', Ban, 'warning'),
  'org.billing_cap_set': a('Overage cap changed', Pencil, 'info'),
  'org.billing_close': a('Billing closed', Ban, 'warning'),
};
