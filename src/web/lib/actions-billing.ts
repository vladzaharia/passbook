import type { LucideIcon } from 'lucide-react';
import { Check, Link2, Pause, RefreshCw, Send, Undo2, X } from 'lucide-react';
import { ACTION_ICON as I } from './action-icons.ts';
import type { Tone } from './status.ts';

const a = (label: string, icon: LucideIcon, tone: Tone) => ({ label, icon, tone });

/** Plan changes, overage caps, closing billing and linked orgs, recorded by the billing module. */
export const BILLING_ACTIONS = {
  'billing.linkage_combine': a('Orgs combined on one bill', Link2, 'info'),
  'billing.linkage_dismiss': a('Linked orgs dismissed', X, 'info'),
  'billing.credit_create': a('Credit granted', I.edit, 'info'),
  'billing.credit_revoke': a('Credit revoked', X, 'warning'),
  'billing.statement_approve': a('Statement approved', Check, 'success'),
  'billing.statement_rerate': a('Statement re-rated', RefreshCw, 'info'),
  'billing.statement_issue': a('Statement issued', Send, 'info'),
  'org.billing_close': a('Billing closed', Pause, 'warning'),
  'org.billing_cap_set': a('Overage cap changed', I.edit, 'info'),
  'org.billing_plan_change': a('Plan changed', I.edit, 'info'),
  'org.billing_plan_undo': a('Plan change undone', Undo2, 'info'),
  'org.billing_scheduled_change_removed': a('Scheduled plan change removed', Undo2, 'info'),
};
