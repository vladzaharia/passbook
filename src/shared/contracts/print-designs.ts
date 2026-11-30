import { z } from 'zod';
import { IdSchema } from './common.ts';

export const CALIBRATION_SIZES = ['cr80', 'cr80p'] as const;

export const CalibrationQuerySchema = z.object({
  size: z.enum(CALIBRATION_SIZES).describe('cr80 is landscape, cr80p portrait.'),
});
export type CalibrationQuery = z.infer<typeof CalibrationQuerySchema>;

export const CalibrationParamsSchema = z.strictObject({ orgId: IdSchema });
