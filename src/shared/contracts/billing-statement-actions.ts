import { z } from 'zod';
import { STATEMENT_ACTIONS } from '../billing/statement-machine.ts';
import {
  StatementKindSchema,
  StatementSchema,
  StatementStatusSchema,
  StatementWithLinesSchema,
} from './billing-statements.ts';
import { IdSchema, PageQuerySchema, pageOf, TimestampSchema } from './common.ts';

export const VOID_REASONS = ['duplicate', 'wrong_figures', 'customer_request', 'other'] as const;
export const WRITE_OFF_REASONS = [
  'customer_gone',
  'disputed',
  'small_balance',
  'goodwill',
  'other',
] as const;
export const REFUND_REASONS = [
  'customer_request',
  'service_issue',
  'duplicate_payment',
  'goodwill',
  'other',
] as const;
export const FAILURE_REASONS = ['declined', 'expired', 'insufficient', 'other'] as const;

export const ACTION_SOURCES = ['admin', 'webhook', 'poll', 'system'] as const;
/** What `billing_statement_actions.action` records: the admin's ten, as the facts they leave. */
export const ACTION_FACTS = [
  'approve',
  'rerate',
  'issue',
  'void',
  'reissue',
  'invoiced',
  'paid',
  'payment_failed',
  'written_off',
  'refunded',
  'remote_voided',
] as const;

const NoteSchema = z.string().trim().min(1).max(500);
const DateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'A date as YYYY-MM-DD.');
const ReferenceSchema = z.string().regex(/^[A-Za-z0-9 ._/#-]{1,64}$/);
const RevisionSchema = z.number().int().min(0).describe('The revision the person saw.');

/** A note is required when the reason is `other`. */
const needsNote = <T extends z.ZodType<{ reason: string; note?: string | undefined }>>(s: T) =>
  s.refine((b) => b.reason !== 'other' || b.note !== undefined, {
    message: 'A note is required when the reason is other.',
    path: ['note'],
  });

export const StatementActionParamsSchema = z.strictObject({ sid: IdSchema });
export const StatementApproveBodySchema = z.strictObject({
  revision: RevisionSchema,
  note: NoteSchema.optional(),
});
export const StatementRerateBodySchema = z.strictObject({ revision: RevisionSchema });
export const StatementIssueBodySchema = z.strictObject({ revision: RevisionSchema });
export const StatementReissueBodySchema = z.strictObject({
  revision: RevisionSchema,
  note: NoteSchema.optional(),
});
export const StatementMarkInvoicedBodySchema = z.strictObject({
  revision: RevisionSchema,
  number: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._/-]{0,63}$/),
  dueDate: DateSchema,
});
export const StatementMarkPaidBodySchema = z.strictObject({
  revision: RevisionSchema,
  amountMinor: z.number().int().min(1),
  paidOn: DateSchema,
  reference: ReferenceSchema.optional(),
});
export const StatementMarkFailedBodySchema = z.strictObject({
  revision: RevisionSchema,
  reason: z.enum(FAILURE_REASONS),
  failedOn: DateSchema,
});
export const StatementWriteOffBodySchema = needsNote(
  z.strictObject({
    revision: RevisionSchema,
    reason: z.enum(WRITE_OFF_REASONS),
    note: NoteSchema.optional(),
  }),
);
export const StatementRefundBodySchema = needsNote(
  z.strictObject({
    paymentId: IdSchema,
    amountMinor: z.number().int().min(1),
    refundedOn: DateSchema,
    reason: z.enum(REFUND_REASONS),
    reference: ReferenceSchema.optional(),
    note: NoteSchema.optional(),
  }),
);
export const StatementVoidBodySchema = needsNote(
  z.strictObject({
    revision: RevisionSchema,
    reason: z.enum(VOID_REASONS),
    note: NoteSchema.optional(),
  }),
);
export const CreditRevokeBodySchema = z.strictObject({ note: NoteSchema.optional() });
export const CreditRevokeParamsSchema = z.strictObject({ id: IdSchema, creditId: IdSchema });

export const PlatformStatementListQuerySchema = PageQuerySchema.extend({
  status: StatementStatusSchema.optional(),
  kind: StatementKindSchema.optional(),
  orgId: IdSchema.optional(),
  cursor: z
    .string()
    .regex(/^\d{1,16}_[A-Za-z0-9-]{1,64}$/, 'Not a cursor from this list.')
    .optional(),
});
export const PlatformStatementListSchema = pageOf(StatementSchema);
export type PlatformStatementListDto = z.infer<typeof PlatformStatementListSchema>;

export const StatementInvoiceSchema = z.object({
  number: z.string(),
  dueOn: DateSchema,
  dueAt: TimestampSchema,
});

export const StatementPaymentSchema = z.object({
  id: z.string(),
  kind: z.enum(['payment', 'refund', 'failure', 'write_off']),
  amountMinor: z.number().int().min(0),
  refundsPaymentId: z.string().nullable(),
  occurredOn: DateSchema,
  occurredAt: TimestampSchema,
  reason: z.string().nullable(),
  reference: z.string().nullable(),
});

export const StatementCreditApplicationSchema = z.object({
  creditId: z.string(),
  amountMinor: z.number().int().min(1),
  state: z.enum(['applied', 'reversed']),
});

export const StatementActionRowSchema = z.object({
  id: z.string(),
  action: z.enum(ACTION_FACTS),
  fromStatus: z.string(),
  toStatus: z.string(),
  fromRevision: z.number().int(),
  toRevision: z.number().int(),
  totalMinor: z.number().int(),
  amountMinor: z.number().int().nullable(),
  reason: z.string().nullable(),
  note: z.string().nullable(),
  source: z.enum(ACTION_SOURCES),
  actor: z.object({ kind: z.enum(['user', 'api_key']), id: z.string() }).nullable(),
  createdAt: TimestampSchema,
});

export const PlatformStatementDetailSchema = StatementWithLinesSchema.extend({
  invoice: StatementInvoiceSchema.nullable(),
  payments: z.array(StatementPaymentSchema),
  creditApplications: z.array(StatementCreditApplicationSchema),
  actions: z.array(StatementActionRowSchema),
  invoiceRef: z.object({ remoteStatus: z.string(), rank: z.number().int() }).nullable(),
  provider: z.object({ id: z.string(), capabilities: z.record(z.string(), z.boolean()) }),
  previousTotalMinor: z.number().int().nullable(),
  allowedActions: z.array(z.enum(STATEMENT_ACTIONS)),
});

export type PlatformStatementDetailDto = z.infer<typeof PlatformStatementDetailSchema>;

export const StatementRerateResultSchema = PlatformStatementDetailSchema.extend({
  changed: z.boolean(),
});
export type StatementRerateResultDto = z.infer<typeof StatementRerateResultSchema>;
