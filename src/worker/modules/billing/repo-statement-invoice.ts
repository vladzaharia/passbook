import { type GrantCond, notExists } from '../../platform/authority-cond.ts';
import type { Grant } from '../../platform/authority-grant.ts';

export interface InvoiceRow {
  orgId: string;
  sid: string;
  provider: string;
  remoteInvoiceId: string;
  number: string;
  dueOn: string;
  dueAt: number;
  totalMinor: number;
  eventId: string;
  now: number;
}

/** The statement's invoice row, once: a second writer finds it taken and writes nothing. */
export function insertInvoice(g: Grant, i: InvoiceRow, when: GrantCond[]) {
  g.insertSelect(
    'billing_invoices',
    [
      'statement_id',
      'org_id',
      'provider',
      'remote_invoice_id',
      'number',
      'due_on',
      'due_at',
      'total_minor',
      'finalized_at',
      'inbound_event_id',
      'created_at',
    ],
    [
      i.sid,
      i.orgId,
      i.provider,
      i.remoteInvoiceId,
      i.number,
      i.dueOn,
      i.dueAt,
      i.totalMinor,
      i.now,
      i.eventId,
      i.now,
    ],
    {
      when: [...when, notExists('billing_invoices', { org_id: i.orgId, statement_id: i.sid })],
    },
  );
}
