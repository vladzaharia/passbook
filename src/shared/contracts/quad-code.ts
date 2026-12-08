import { z } from 'zod';
import { normaliseQuadCode, QUAD_LENGTH, quadText } from '../quad-code.ts';
import { IdSchema, ModeSchema } from './common.ts';

/** Output: `XXXX XXXX`. */
export const QuadCodeSchema = z
  .string()
  .regex(/^[2-9CFHJKMPRTVWX]{4} [2-9CFHJKMPRTVWX]{4}$/, 'Enter the 8-character code.');

/** Input: any spacing, case or look-alike; the value is the canonical `XXXX XXXX`. */
export const QuadCodeInputSchema = z
  .string()
  .max(24)
  .transform((raw, ctx) => {
    const code = normaliseQuadCode(raw);
    if (code === null) {
      ctx.addIssue({ code: 'custom', message: `Enter the ${QUAD_LENGTH}-character code.` });
      return z.NEVER;
    }
    return quadText(code);
  })
  .pipe(QuadCodeSchema);

/** An offline roster entry's tag: HMAC(quadKey, QuadCode), 6 hex. About 1,500 codes share a tag, so a tag cannot recover a code. */
export const QuadRosterTagSchema = z.string().regex(/^[0-9a-f]{6}$/);

/** One run of Reset QuadCodes for the organization and the mode of the caller. */
/** A new run may start this long after the last one began. */
export const QUAD_RESET_COOLDOWN_MS = 60 * 60 * 1000;

export const QuadResetStatusSchema = z.object({
  id: IdSchema,
  mode: ModeSchema,
  total: z.number().int().min(0),
  done: z.number().int().min(0),
  /** Passes whose new code could not be made: their old code answers replaced. */
  failed: z.number().int().min(0),
  startedAt: z.number().int(),
  finishedAt: z.number().int().nullable(),
  /** `finished_with_failures`: some passes kept their old code or got no new one. */
  state: z.enum(['running', 'done', 'finished_with_failures']),
});
export type QuadResetStatus = z.infer<typeof QuadResetStatusSchema>;

/** The newest run, or null when the mode has never had one. */
export const QuadResetReadSchema = z.object({ reset: QuadResetStatusSchema.nullable() });
export type QuadResetRead = z.infer<typeof QuadResetReadSchema>;
