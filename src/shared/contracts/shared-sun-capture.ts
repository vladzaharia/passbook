import { z } from 'zod';
import { UuidV7Schema } from './scan-base.ts';
import { PresentationIntentSchema } from './scan-credentials.ts';
import { SharedReaderEnvelopeSchema } from './shared-sun-presentation.ts';

export const SHARED_SUN_CAPTURE = 'sharedSunCapture';
const frame = { version: z.literal(2), id: UuidV7Schema };

// Version 2 negotiated at hello. The native adapter also checks its managed pairing and intent
// before taking the antenna. Only a sealed envelope crosses the bridge.
export const SharedCaptureCommandSchema = z.discriminatedUnion('op', [
  z.strictObject({
    ...frame,
    op: z.literal(SHARED_SUN_CAPTURE),
    intent: PresentationIntentSchema.strict(),
  }),
  z.strictObject({ ...frame, op: z.literal('sharedSunCancel') }),
]);
export const SharedCaptureEventSchema = z.discriminatedUnion('event', [
  z.strictObject({
    ...frame,
    event: z.literal(SHARED_SUN_CAPTURE),
    sealed: SharedReaderEnvelopeSchema,
  }),
  z.strictObject({ ...frame, event: z.literal('sharedSunCancelled') }),
]);
export type SharedCaptureCommand = z.infer<typeof SharedCaptureCommandSchema>;
export type SharedCaptureEvent = z.infer<typeof SharedCaptureEventSchema>;

// Delivered privately by the issuer to the specific signed-in beneficiary, never in a URL.
export const SharedHandoffSchema = z
  .strictObject({
    handoff: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    intent: PresentationIntentSchema.strict().extend({ actionId: z.literal('handover') }),
  })
  .refine((packet) => packet.handoff === packet.intent.signature);
export type SharedHandoff = z.infer<typeof SharedHandoffSchema>;
