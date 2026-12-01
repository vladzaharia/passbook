import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

// The same Idempotency-Key returns the same run: a retry does not start a second one.
const run = await pb.assistantRuns.start(
  { target: { kind: 'new' }, message: 'A gym membership pass in teal with the member name and a QR code' },
  { idempotencyKey: 'ai-gym-1' },
);
console.log(run.runId);
