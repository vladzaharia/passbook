import { z } from 'zod';
import { ScanSurfaceChoiceSchema, ScanSurfaceSchema } from './contracts/scan-device.ts';

/** Zod forms of the stored layouts in `scan-surfaces.ts`; kept apart so the scanner entry never loads zod contracts. */
export const StoredSurfaceSchema = z.enum([...ScanSurfaceChoiceSchema.options, 'desk', 'customer']);
export const StoredEffectiveSurfaceSchema = z.enum([
  ...ScanSurfaceSchema.options,
  'desk',
  'customer',
]);
