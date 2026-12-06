import { z } from 'zod';

/**
 * The practice codes of one Test device's kit, for the "No printout" sheet. Only the persona and the
 * scannable code: no holder, pass id, seed or counter. `practiceCode` is the one code field that may
 * appear in an API body, and only on `GET /scan/practice-kit/codes` (`rolling-canary-names.ts`).
 */
export const PracticeCodeSchema = z.object({
  personaId: z.string(),
  practiceCode: z.string().min(1),
});

export const PracticeCodesSchema = z.object({ personas: z.array(PracticeCodeSchema) });
export type PracticeCodes = z.infer<typeof PracticeCodesSchema>;
