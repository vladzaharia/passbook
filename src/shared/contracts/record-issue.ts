import { z } from 'zod';
import { RecordSubjectsSchema } from '../credential-offline-subjects.ts';
import { LINK_RECORD_BYTES, recordFits } from '../tag-record-fit.ts';
import { IdSchema } from './common.ts';
import { CredentialOfflineScopeSchema } from './credential-offline.ts';

const layout = z.discriminatedUnion('chip', [
  z.strictObject({
    chip: z.literal('ntag213'),
    linkBytes: z.literal(LINK_RECORD_BYTES),
    preservedBytes: z.literal(5),
    availableBytes: z.literal(144),
  }),
  z.strictObject({
    chip: z.literal('ntag215'),
    linkBytes: z.literal(LINK_RECORD_BYTES),
    preservedBytes: z.literal(0),
    availableBytes: z.literal(496),
  }),
  z.strictObject({
    chip: z.literal('ntag216'),
    linkBytes: z.literal(LINK_RECORD_BYTES),
    preservedBytes: z.literal(0),
    availableBytes: z.literal(872),
  }),
]);

// This is one prepared Basic stock job, not a general signing or card-programming endpoint.
export const RecordIssueRequestSchema = z
  .strictObject({
    scope: CredentialOfflineScopeSchema.extend({ profile: z.literal('basic') }),
    jobId: IdSchema,
    bindingId: IdSchema,
    step: z.literal(1),
    kid: z.number().int().min(0).max(255),
    uid: z.string().regex(/^(?!08)[0-9a-fA-F]{14}$/),
    layout,
    subjects: RecordSubjectsSchema.min(1).max(128),
  })
  .refine((request) => {
    const selected = request.subjects.find((s) => s.bindingId === request.bindingId);
    return (
      !!selected &&
      recordFits(request.layout, selected.units.length) &&
      selected.units.every((unit) => unit.startHours + unit.durationHours <= 8)
    );
  }, 'Select one assigned carrier with a fitting, bounded image.');
export type RecordIssueRequest = z.infer<typeof RecordIssueRequestSchema>;

export const RecordIssueResultSchema = z.strictObject({
  recordId: z.string().regex(/^[0-9a-f]{64}$/),
});
export type RecordIssueResult = z.infer<typeof RecordIssueResultSchema>;
