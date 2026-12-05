import { IDS } from './example-world.ts';

const OP = 'billing.postPlatformBillingStatementsBySid';

export const COLLECT_SEEDS: Record<string, unknown> = {
  [`${OP}MarkInvoiced request`]: { revision: 4, number: 'NWC-2026-12', dueDate: '2027-01-14' },
  [`${OP}MarkPaid request`]: {
    revision: 5,
    amountMinor: 12800,
    paidOn: '2026-12-20',
    reference: 'ACH 4471',
  },
  [`${OP}MarkFailed request`]: { revision: 5, reason: 'declined', failedOn: '2026-12-18' },
  [`${OP}WriteOff request`]: {
    revision: 5,
    reason: 'customer_gone',
  },
  [`${OP}Refund request`]: {
    paymentId: IDS.pass as string,
    amountMinor: 2500,
    refundedOn: '2026-12-28',
    reason: 'customer_request',
    reference: 'ACH 4480',
  },
};
