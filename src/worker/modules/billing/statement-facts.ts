/**
 * The fact key of each effect on a statement, built in one place. `billing_statement_actions` is unique on
 * (statement_id, fact_key), so an effect that two writers try (a twin webhook, an admin retry) happens once.
 */
export const factKey = {
  approve: 'approve',
  /** `revision` is the one the re-rate produces. */
  rerate: (revision: number) => `rerate:r${revision}`,
  issue: 'issue',
  void: 'void',
  reissue: 'reissue',
  invoiced: 'invoiced',
  paid: 'paid',
  writtenOff: 'written_off',
  remoteVoided: 'remote_voided',
  refund: (remoteRefundId: string) => `refund:${remoteRefundId}`,
  /** An admin failure is keyed by its own event, a webhook one by the invoice and when the collector says it failed. */
  failureAdmin: (eventId: string) => `failure:${eventId}`,
  failureWebhook: (remoteInvoiceId: string, occurredAt: number) =>
    `failure:${remoteInvoiceId}:${occurredAt}`,
} as const;
