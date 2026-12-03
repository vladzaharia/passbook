import { z } from 'zod';

const Common = {
  remoteEventId: z.string().min(1).max(200),
  occurredAt: z.number().int().nonnegative(),
  remoteCustomerId: z.string().min(1).max(255),
};
const RemoteId = z.string().min(1).max(255);
const Minor = z.number().int().nonnegative();

/** What a provider tells PassBook, normalized: no names, emails or addresses. */
export const BillingInboundEventSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('invoice.finalized'),
    ...Common,
    remoteInvoiceId: RemoteId,
    statementId: z.string().min(1).max(255).nullable(),
    number: z.string().min(1).max(100).nullable(),
    dueAt: z.number().int().nonnegative().nullable(),
    totalMinor: Minor,
  }),
  z.strictObject({
    type: z.literal('invoice.paid'),
    ...Common,
    remoteInvoiceId: RemoteId,
    paidMinor: Minor,
    paidAt: z.number().int().nonnegative(),
    remotePaymentId: RemoteId,
  }),
  z.strictObject({
    type: z.literal('invoice.payment_failed'),
    ...Common,
    remoteInvoiceId: RemoteId,
    reason: z.enum(['declined', 'expired', 'insufficient', 'other']),
  }),
  z.strictObject({
    type: z.literal('invoice.uncollectible'),
    ...Common,
    remoteInvoiceId: RemoteId,
  }),
  z.strictObject({ type: z.literal('invoice.voided'), ...Common, remoteInvoiceId: RemoteId }),
  z.strictObject({
    type: z.literal('payment.refunded'),
    ...Common,
    remotePaymentId: RemoteId,
    remoteRefundId: RemoteId,
    amountMinor: Minor,
    refundedAt: z.number().int().nonnegative(),
  }),
  z.strictObject({ type: z.literal('customer.deleted'), ...Common }),
]);
export type BillingInboundEvent = z.infer<typeof BillingInboundEventSchema>;
export const BILLING_INBOUND_TYPES = BillingInboundEventSchema.options.map(
  (o) => o.shape.type.value,
);
