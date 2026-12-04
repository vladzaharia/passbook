import { z } from 'zod';
import { EmailSchema, IdSchema, pageOf, TimestampSchema } from './common.ts';

export const DataRequestKindSchema = z.enum(['export', 'erasure']);
export type DataRequestKind = z.infer<typeof DataRequestKindSchema>;

export const DataRequestStateSchema = z.enum([
  'open',
  'erasing',
  'on_hold',
  'done',
  'declined',
  'withdrawn',
]);
export type DataRequestState = z.infer<typeof DataRequestStateSchema>;

export const DeclineReasonSchema = z.enum([
  'legal_obligation',
  'contract',
  'not_identified',
  'other',
]);
export type DeclineReason = z.infer<typeof DeclineReasonSchema>;

/** Days a holder waits, and the most one extension adds. */
export const DATA_REQUEST_DUE_DAYS = 30;
export const DATA_REQUEST_EXTENSION_DAYS = 60;

const PlainNote = (max: number) => z.string().trim().min(1).max(max);

export const CreateDataRequestSchema = z.object({
  orgId: IdSchema,
  kind: DataRequestKindSchema,
  note: PlainNote(1000).optional(),
});
export type CreateDataRequest = z.infer<typeof CreateDataRequestSchema>;

export const DataRequestPhaseSchema = z.enum(['passes', 'scrub', 'receipt']);
export type DataRequestPhase = z.infer<typeof DataRequestPhaseSchema>;

/** How an org admin confirmed who the person is, when filing on their behalf. */
export const VerifiedBySchema = z.enum(['in_person', 'email_link', 'contract', 'other']);
export type VerifiedBy = z.infer<typeof VerifiedBySchema>;

/** An org admin or key files on the holder's behalf: name the person by email, pass ids or external ids. */
export const AdminCreateDataRequestSchema = z
  .object({
    kind: DataRequestKindSchema,
    contactEmail: EmailSchema.optional(),
    passIds: z.array(IdSchema).max(500).optional(),
    externalIds: z.array(z.string().trim().min(1).max(200)).max(500).optional(),
    verifiedBy: VerifiedBySchema,
    note: PlainNote(1000).optional(),
  })
  .refine((v) => v.contactEmail || v.passIds?.length || v.externalIds?.length, {
    message: 'Name the person by email, pass ids or external ids.',
  });
export type AdminCreateDataRequest = z.infer<typeof AdminCreateDataRequestSchema>;

export const ApproveDataRequestSchema = z.object({ rowVersion: z.number().int().nonnegative() });

export const ErasedCountsSchema = z.object({
  passes: z.number().int().nonnegative(),
  objects: z.number().int().nonnegative(),
  scrubbedRows: z.number().int().nonnegative(),
});
export type ErasedCounts = z.infer<typeof ErasedCountsSchema>;

export const DeclineDataRequestSchema = z.object({
  reason: DeclineReasonSchema,
  message: PlainNote(500),
});

export const ExtendDataRequestSchema = z.object({
  message: PlainNote(500),
  /** Days added to the due date, once. */
  days: z
    .number()
    .int()
    .min(1)
    .max(DATA_REQUEST_EXTENSION_DAYS)
    .default(DATA_REQUEST_EXTENSION_DAYS),
});

export const DataRequestQuerySchema = z.object({ state: DataRequestStateSchema.optional() });

/** A request as the holder sees it. */
export const MyDataRequestSchema = z.object({
  id: IdSchema,
  orgId: IdSchema,
  orgName: z.string(),
  kind: DataRequestKindSchema,
  state: DataRequestStateSchema,
  createdAt: TimestampSchema,
  dueAt: TimestampSchema,
  closedAt: TimestampSchema.nullable(),
  /** Set when the org's export is ready; `GET /me/data-requests/{id}/export` downloads it for 7 days. */
  exportReady: z.boolean(),
  /** An erasure still inside its 15-minute grace: when it starts. Withdraw works until then; null otherwise. */
  startsAt: TimestampSchema.nullable(),
  /** The org's time zone: where the holder reads times. */
  timeZone: z.string(),
});
export type MyDataRequest = z.infer<typeof MyDataRequestSchema>;
export const MyDataRequestListSchema = z.object({ items: z.array(MyDataRequestSchema) });

/** Every org the holder has a pass in, voided or expired ones included: the orgs a request can be filed with. */
export const MyDataRequestOrgsSchema = z.object({
  items: z.array(z.object({ orgId: IdSchema, name: z.string() })),
});

/** A request as org admins see it. The holder's email shows to `org:manage` only. */
export const DataRequestSchema = z.object({
  id: IdSchema,
  kind: DataRequestKindSchema,
  state: DataRequestStateSchema,
  createdAt: TimestampSchema,
  dueAt: TimestampSchema,
  overdue: z.boolean(),
  extended: z.boolean(),
  passCount: z.number().int().nonnegative(),
  contactEmail: z.string().nullable(),
  note: z.string().nullable(),
  response: z.string().nullable(),
  declineReason: DeclineReasonSchema.nullable(),
  closedAt: TimestampSchema.nullable(),
  rowVersion: z.number().int().nonnegative(),
  verifiedBy: VerifiedBySchema.nullable(),
  phase: DataRequestPhaseSchema.nullable(),
  erasedCounts: ErasedCountsSchema.nullable(),
  receiptId: IdSchema.nullable(),
  /** An approved erasure still inside its 15-minute grace: when the job may start. Withdraw works until then. */
  startsAt: TimestampSchema.nullable(),
});
export type DataRequest = z.infer<typeof DataRequestSchema>;
export const DataRequestPageSchema = pageOf(DataRequestSchema);
