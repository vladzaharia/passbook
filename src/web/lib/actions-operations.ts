import { Ban, type LucideIcon, Pencil, RotateCcw } from 'lucide-react';
import type { Tone } from './status.ts';

const a = (label: string, icon: LucideIcon, tone: Tone) => ({ label, icon, tone });

/** Stop and Retry on a long-running action (an operation); the words match the tray and the panel. */
export const OPERATION_ACTIONS = {
  'operation.cancelled': a('Stopped an action', Ban, 'warning'),
  'operation.retried': a('Retried an action', RotateCcw, 'info'),
  'org.billing_plan_set': a('Plan changed', Pencil, 'info'),
  'org.billing_cap_set': a('Overage cap changed', Pencil, 'info'),
};
