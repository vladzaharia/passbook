import { z } from 'zod';
import { TimestampSchema } from './common.ts';
import { ScanTypeCountSchema } from './scan-admit.ts';
import { ScanPlaceCountSchema } from './scan-occupancy.ts';

export const ScanCountsSchema = z.object({
  today: z.number().int(),
  event: z
    .object({
      arrived: z.number().int(),
      inside: z.number().int().nullable(),
      expected: z.number().int(),
      capacity: z.number().int().nullable(),
    })
    .nullable(),
  /** The scanner's zone, when it has one. Null on every other scanner. */
  place: ScanPlaceCountSchema.nullable().optional(),
  byType: z.array(ScanTypeCountSchema).optional(),
  /** Identifies today across the org, in this mode. Absent when Identify is off. */
  identified: z.number().int().optional(),
  asOf: TimestampSchema,
  configRev: z.number().int(),
});
