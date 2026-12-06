import { z } from 'zod';

// The inline bulk action names and the "voided by its connection" filter fields, kept beside
// passes.ts, which is at its size limit.

export const BulkPassActionNameSchema = z
  .enum(['void', 'unvoid', 'send_email', 'remove'])
  .describe(
    'unvoid is an override: connection sync voids the pass again only when it next reports the record missing.',
  );

/** `voidedBy` needs `connectionId`; `voidedSince` keeps voids written at or after that time (ms). */
export const VoidedByFilterShape = {
  voidedBy: z
    .literal('connection')
    .optional()
    .describe(
      'connection: voided passes whose current void was written by the connection in connectionId.',
    ),
  voidedSince: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe('With voidedBy: voids at or after this time (ms).'),
};

/** The same fields as list query parameters. */
export const VoidedByQueryShape = {
  voidedBy: VoidedByFilterShape.voidedBy,
  // An empty value is invalid, not 0.
  voidedSince: z.preprocess(
    (value) => (value === '' ? Number.NaN : value),
    z.coerce
      .number()
      .int()
      .min(0)
      .optional()
      .describe('With voidedBy: voids at or after this time (ms).'),
  ),
};
