import { z } from 'zod';
import { TagTechSchema, TagUidSchema } from '../../../shared/contracts/nfc-tag-read.ts';

const NativeTag = z.object({
  uid: TagUidSchema.optional(),
  uidRandom: z.boolean().optional(),
  tech: TagTechSchema,
  ndef: z.object({ type: z.enum(['U', 'T']), value: z.string().min(1).max(1024) }).optional(),
});
export const Scan = z.discriminatedUnion('source', [
  z.object({
    source: z.literal('barcode'),
    id: z.string().min(1).max(100),
    value: z.string().min(1).max(2048),
    method: z.enum(['wedge', 'nfc']).optional(),
  }),
  z.object({
    source: z.literal('nfc-tag'),
    id: z.string().min(1).max(100),
    tag: NativeTag,
  }),
  z.object({
    source: z.literal('apple-vas'),
    id: z.string().min(1).max(100),
    cryptogram: z.string().max(4096),
  }),
]);

export const CustomerDisplay = z.object({ supported: z.boolean(), available: z.boolean() });
export const CustomerBranding = z.strictObject({
  name: z.string().trim().min(1).max(120),
  accent: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .nullable(),
  logoSha: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .nullable(),
});
