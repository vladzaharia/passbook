import { expect, it } from 'vitest';
import vectors from '../../../test/vectors/shared-sun-capture.json';
import {
  SharedCaptureCommandSchema,
  SharedCaptureEventSchema,
  SharedHandoffSchema,
} from './shared-sun-capture.ts';

it('accepts only the four negotiated v2 frame shapes, with no raw card evidence', () => {
  const accepts = (frame: unknown) =>
    SharedCaptureCommandSchema.safeParse(frame).success ||
    SharedCaptureEventSchema.safeParse(frame).success;
  for (const frame of vectors.valid) expect(accepts(frame)).toBe(true);
  for (const frame of vectors.invalid) expect(accepts(frame)).toBe(false);
});

it('requires a handover intent matching the private handoff value', () => {
  const command = SharedCaptureCommandSchema.parse(vectors.valid[0]);
  if (command.op !== 'sharedSunCapture') throw new Error('Expected private capture.');
  const { intent } = command;
  const packet = { handoff: intent.signature, intent: { ...intent, actionId: 'handover' } };
  expect(SharedHandoffSchema.safeParse(packet).success).toBe(true);
  expect(SharedHandoffSchema.safeParse({ ...packet, intent }).success).toBe(false);
  expect(SharedHandoffSchema.safeParse({ ...packet, handoff: 'B'.repeat(43) }).success).toBe(false);
});
