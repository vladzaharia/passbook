/** A sealed unsure read sent as a batch of one; its answer is the first one the server gave that key. */
import type { z } from 'zod';
import type {
  ScanBatchRequestSchema,
  ScanBatchResultSchema,
} from '../../../shared/contracts/scan-session.ts';
import type { ScanApiPort } from '../machine/ports.ts';
import type { ScanOutcome } from '../machine/types.ts';

type Item = Parameters<NonNullable<ScanApiPort['resend']>>[0];

export async function resendSealed(
  item: Item,
  batch: (
    body: z.infer<typeof ScanBatchRequestSchema>,
  ) => Promise<z.infer<typeof ScanBatchResultSchema>>,
): Promise<ScanOutcome> {
  const { key, sealed, method, clientTs, direction } = item;
  const res = await batch({
    items: [{ idempotencyKey: key, sealed, method, clientTs, ...(direction ? { direction } : {}) }],
  });
  const hit = res.items.find((i) => i.idempotencyKey === key);
  if (!hit) throw new Error('Batch returned no answer for the key');
  return hit.outcome;
}
