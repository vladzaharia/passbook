import { z } from 'zod';
import { IdSchema } from './common.ts';
import { PresentationIntentSchema } from './scan-credentials.ts';

const encoded = (length: number) =>
  z
    .string()
    .length(length)
    .regex(/^[A-Za-z0-9_-]+$/);
export const SharedReaderEnvelopeSchema = z.strictObject({
  version: z.literal(1),
  readerId: IdSchema,
  readerGeneration: z.number().int().positive().max(0xffffffff),
  ephemeral: encoded(87),
  iv: encoded(16),
  ciphertext: z
    .string()
    .min(24)
    .max(2048)
    .regex(/^[A-Za-z0-9_-]+$/),
  signature: encoded(86),
});
export const SharedPresentationSchema = z.strictObject({
  intent: PresentationIntentSchema,
  sealed: SharedReaderEnvelopeSchema,
});
export type SharedPresentation = z.infer<typeof SharedPresentationSchema>;
export type SharedReaderEnvelope = z.infer<typeof SharedReaderEnvelopeSchema>;
