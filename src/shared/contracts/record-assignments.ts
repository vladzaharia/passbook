import { z } from 'zod';
import { RecordSubjectSchema } from '../credential-offline-subjects.ts';
import { IdSchema } from './common.ts';

export const RecordAssignmentRequestSchema = z.strictObject({ orgId: IdSchema, passId: IdSchema });
export const RecordAssignmentSchema = RecordSubjectSchema.omit({ units: true }).extend({
  orgId: IdSchema,
  passId: IdSchema,
  templateId: IdSchema,
  hint: z.string().regex(/^[0-9A-F]{4}$/),
});
export const RecordAssignmentsSchema = z.strictObject({ items: z.array(RecordAssignmentSchema) });
export type RecordAssignment = z.infer<typeof RecordAssignmentSchema>;
export type RecordAssignments = z.infer<typeof RecordAssignmentsSchema>;
