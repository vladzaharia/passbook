import { z } from 'zod';
import { IdSchema } from './common.ts';
import { UuidV7Schema } from './scan-base.ts';

export const KioskDeskAdmitSchema = z.strictObject({
  caseId: IdSchema,
  continuation: IdSchema,
  idempotencyKey: UuidV7Schema,
});
export type KioskDeskAdmit = z.infer<typeof KioskDeskAdmitSchema>;

export const KioskDeskAdmittedSchema = z.discriminatedUnion('screen', [
  z.strictObject({ screen: z.literal('welcome'), card: z.strictObject({ band: z.literal('in') }) }),
  z.strictObject({ screen: z.literal('see_desk') }),
]);
