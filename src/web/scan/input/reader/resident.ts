import { z } from 'zod';
import { IdSchema } from '../../../../shared/contracts/common.ts';
import { UuidV7Schema } from '../../../../shared/contracts/scan-base.ts';
import { PresentationIntentSchema } from '../../../../shared/contracts/scan-credentials.ts';

const scope = {
  installation: IdSchema,
  antenna: IdSchema,
  readerId: IdSchema,
  generation: z.number().int().positive().safe(),
  session: IdSchema,
  encounter: IdSchema,
};
const armSchema = z.strictObject({ ...scope, intent: PresentationIntentSchema });
const statusSchema = z.strictObject({
  ...scope,
  idempotencyKey: UuidV7Schema,
  state: z.enum(['pending', 'closed', 'assistance']),
});

type Arm = z.infer<typeof armSchema>;
type Status = z.infer<typeof statusSchema>;

/** Only an authenticated resident channel can implement this port. It has no raw read or passage command. */
export interface ResidentHost {
  arm(request: Arm, signal: AbortSignal): Promise<unknown>;
  recover(request: Arm, signal: AbortSignal): Promise<unknown>;
  cancel(request: Arm, signal: AbortSignal): Promise<unknown>;
}

/** A browser can request disposition of one signed encounter. Only the host can render a live decision. */
export async function residentEncounter(
  host: ResidentHost,
  request: Arm,
  operation: 'arm' | 'recover' | 'cancel',
  signal: AbortSignal,
): Promise<Status> {
  const context = armSchema.parse(request);
  signal.throwIfAborted();
  const response = await host[operation](structuredClone(context), signal);
  signal.throwIfAborted();
  const result = statusSchema.parse(response);
  if (
    result.idempotencyKey !== context.intent.idempotencyKey ||
    result.encounter !== context.encounter ||
    result.session !== context.session ||
    result.installation !== context.installation ||
    result.antenna !== context.antenna ||
    result.readerId !== context.readerId ||
    result.generation !== context.generation
  )
    throw new Error('The lane encounter changed.');
  return result;
}
