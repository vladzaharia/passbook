import { z } from 'zod';
import { SaveVersionResponseSchema } from './template-versions.ts';

/** Ops are checked one by one on the server with the designer's full op schema. */
export const ApplyOpsSchema = z.object({
  /** The version the ops were written against; it must still be the template's newest. */
  baseVersion: z.string().min(1).max(64),
  /** Designer ops. An image is `{ name }` of a file the template already has. */
  ops: z.array(z.record(z.string(), z.unknown())).min(1).max(200),
});
export type ApplyOpsRequest = z.infer<typeof ApplyOpsSchema>;

const BoolQuery = z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1');

/** `dryRun` validates and builds only; nothing is saved. */
export const ApplyOpsQuerySchema = z.object({ dryRun: BoolQuery.optional() });

/** The report of the version the ops make, saved or not. */
export const ApplyOpsResponseSchema = SaveVersionResponseSchema;
export type ApplyOpsResponse = z.infer<typeof ApplyOpsResponseSchema>;
