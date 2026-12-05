import type { LucideIcon } from 'lucide-react';
import { Ban, Check, Link2, Pause, RefreshCw, Send, Undo2, X } from 'lucide-react';
import { ACTION_ICON as I } from './action-icons.ts';
import type { Tone } from './status.ts';

const a = (label: string, icon: LucideIcon, tone: Tone) => ({ label, icon, tone });

/** Plan changes, overage caps, closing billing and linked orgs, recorded by the billing module. */
export const BILLING_ACTIONS = {
  'billing.credit_create': a('Credit added', I.create, 'success'),
  'billing.linkage_combine': a('Orgs combined on one bill', Link2, 'info'),
  'billing.linkage_dismiss': a('Linked orgs dismissed', X, 'info'),
  'billing.credit_revoke': a('Credit revoked', X, 'warning'),
  'billing.statement_approve': a('Statement approved', Check, 'success'),
  'billing.statement_rerate': a('Statement re-rated', RefreshCw, 'info'),
  'billing.statement_issue': a('Statement issued', Send, 'info'),
  'billing.statement_void': a('Statement voided', Ban, 'danger'),
  'billing.statement_reissue': a('Statement reissued', RefreshCw, 'info'),
  'billing.statement_mark_invoiced': a('Invoice recorded', Send, 'info'),
  'billing.statement_mark_paid': a('Payment recorded', Check, 'success'),
  'billing.statement_mark_failed': a('Payment failure recorded', X, 'warning'),
  'billing.statement_write_off': a('Statement written off', X, 'warning'),
  'billing.statement_refund': a('Payment refunded', Undo2, 'info'),
  'billing.quote_save': a('Quote saved', I.edit, 'info'),
  'billing.quote_update': a('Quote changed', I.edit, 'info'),
  'billing.quote_send': a('Quote sent', Send, 'info'),
  'billing.quote_expire': a('Quote expired', X, 'info'),
  'billing.quote_accept': a('Quote accepted', Check, 'success'),
  'org.billing_close': a('Billing closed', Pause, 'warning'),
  'org.billing_cap_set': a('Overage cap changed', I.edit, 'info'),
  'org.billing_plan_change': a('Plan changed', I.edit, 'info'),
  'org.billing_plan_undo': a('Plan change undone', Undo2, 'info'),
  'org.billing_scheduled_change_removed': a('Scheduled plan change removed', Undo2, 'info'),
};
