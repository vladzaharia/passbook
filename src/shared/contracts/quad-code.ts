import { z } from 'zod';
import { normaliseQuadCode, QUAD_LENGTH, quadText } from '../quad-code.ts';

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

/** An offline roster entry's tag: HMAC(quadKey, QuadCode), 32 hex. */
export const QuadRosterTagSchema = z.string().regex(/^[0-9a-f]{32}$/);
