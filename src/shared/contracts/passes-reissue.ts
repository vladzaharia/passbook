import { z } from 'zod';
import { IdSchema } from './common.ts';

export const BulkReissueSchema = z
  .object({
    /** Required for an upgrade; a re-sign may omit it to cover every template of the identity. */
    templateId: IdSchema.optional(),
    version: z.string().optional(),
    orgId: IdSchema.optional(),
    /** `resign` rebuilds under each pass's current template version, without pushes. */
    cause: z.enum(['template_upgrade', 'resign']).default('template_upgrade'),
    /** Limits the run to passes signed by one identity. */
    identityId: IdSchema.optional(),
  })
  .refine((b) => b.templateId || (b.cause === 'resign' && b.identityId), {
    message: 'templateId is required unless re-signing an identity.',
    path: ['templateId'],
  });
export const BulkReissueResponseSchema = z.object({
  workflowInstanceId: z.string(),
  /** The operation that shows the run; null for a run with no operation (a platform-wide rebuild). */
  operationId: z.string().nullable(),
});
