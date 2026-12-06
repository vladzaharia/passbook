import { z } from 'zod';
import { IdSchema, TimestampSchema } from './common.ts';
import { QuadCodeSchema } from './quad-code.ts';

/** `used` is reserved and never written: single use lives on the pass. Removing it would break clients. */
export const PRINT_STATUSES = ['active', 'voided', 'used'] as const;
export const PrintStatusSchema = z.enum(PRINT_STATUSES);

/** Why a print ended; `replaced` is a reprint, the rest follow the pass or an explicit void. */
export const PRINT_VOID_CAUSES = [
  'replaced',
  'manual',
  'holder',
  'pass_voided',
  'holder_change',
  'transfer',
  'new_code',
  'channel_off',
  'code_format',
] as const;
export const PrintVoidCauseSchema = z.enum(PRINT_VOID_CAUSES);
export type PrintVoidCause = z.infer<typeof PrintVoidCauseSchema>;

export const PassPrintSchema = z.object({
  id: IdSchema,
  passId: IdSchema,
  generation: z.number().int().min(1),
  status: PrintStatusSchema,
  /** The pass version the print was made from; null for a print made before versions were recorded. */
  passVersion: z.number().int().min(1).nullable(),
  /**
   * The pass shows different values than this print was drawn from. Only an active print is ever stale.
   * Not stale means re-drawn from the current values, not proof that the paper on hand is new.
   */
  stale: z.boolean(),
  createdAt: TimestampSchema,
  voidedAt: TimestampSchema.nullable(),
  voidCause: z.string().nullable(),
  /** When the print's add-to-phone code was used; null while unused. */
  claimedAt: TimestampSchema.nullable(),
  /** The paper size of the active print's design (`cr80`, `a4`); only the list sets it. */
  size: z.string().optional(),
  /** The print's 8-character code, derived on read; absent when it cannot be derived. */
  quadCode: QuadCodeSchema.nullable().optional(),
});
export type PassPrint = z.infer<typeof PassPrintSchema>;

/** A minted print. `code` is shown to the printer once per request and never stored or logged. */
export const MintedPrintSchema = PassPrintSchema.extend({ code: z.string() });
export type MintedPrint = z.infer<typeof MintedPrintSchema>;

export const PassPrintsResponseSchema = z.object({
  prints: z.array(PassPrintSchema),
  /** The paper size of the pass's design, with or without a print; absent when it cannot be drawn. */
  size: z.string().optional(),
});

export const PrintParamSchema = z.object({ id: IdSchema, printId: IdSchema });

export const PRINT_FACES = ['front', 'back', 'all'] as const;
export type PrintFace = (typeof PRINT_FACES)[number];
export const PRINT_TURNS = ['0', '180'] as const;
export type PrintTurn = 0 | 180;

/** Passes one bulk Print takes: each is minted in the request, and one PDF carries them all. */
export const PRINT_BULK_MAX = 50;

export const BulkPrintSchema = z.object({
  ids: z.array(IdSchema).min(1).max(PRINT_BULK_MAX),
  orgId: IdSchema,
  /** Cards only: `front` or `back` make one part; `all` makes a part of fronts and one of backs. Other sizes ignore it. */
  face: z.enum(PRINT_FACES).default('all'),
  /** Re-mints only the passes whose active print is under an older key version; every other pass is skipped. */
  oldKey: z.boolean().default(false),
});

export const BulkPrintStartedSchema = z.object({
  jobId: z.string(),
  /** Tickets in the PDF. */
  count: z.number().int(),
  skipped: z.array(z.object({ id: IdSchema, code: z.string(), reason: z.string().optional() })),
  /** The operation that shows the job; null when nothing was printed. */
  operationId: z.string().nullable(),
});
export type BulkPrintStarted = z.infer<typeof BulkPrintStartedSchema>;

/** What fitting did to blocks across a part: counts, and up to 20 passes that lost one. */
export const BulkPrintFitSchema = z.object({
  dropped: z.number().int(),
  ellipsized: z.number().int(),
  /** A block left undrawn for want of room. */
  overflow: z.number().int(),
  moved: z.number().int(),
  /** Blocks of a region the design leaves out at this size, counted apart from drops. */
  omitted: z.number().int().optional(),
  passes: z.array(z.string()).max(20),
});
export type BulkPrintFit = z.infer<typeof BulkPrintFitSchema>;

/** One PDF of a finished job: the tickets of one size and face, split so each stays inside the image budget. */
export const BulkPrintPartSchema = z.object({
  part: z.number().int().min(1),
  /** `Card, portrait · fronts`, `Paper, A4`; a size split in several says `1 of 2`. */
  label: z.string(),
  size: z.string(),
  face: z.enum(PRINT_FACES),
  count: z.number().int(),
  pages: z.number().int(),
  /** Present only when fitting dropped, ellipsized, left undrawn or moved a block on some ticket. */
  fit: BulkPrintFitSchema.optional(),
});
export type BulkPrintPart = z.infer<typeof BulkPrintPartSchema>;

export const BulkPrintStatusSchema = z.object({
  state: z.enum(['pending', 'ready', 'failed']),
  count: z.number().int(),
  /** Passes left out because their print ended or they could not be read. */
  skipped: z.number().int(),
  engine: z.enum(['pdf-lib']).optional(),
  /** The PDF replaced characters it cannot draw. */
  lossy: z.boolean(),
  /** The PDFs to download, in order; empty until the job is ready. */
  parts: z.array(BulkPrintPartSchema),
});
export type BulkPrintStatus = z.infer<typeof BulkPrintStatusSchema>;

export const BulkPrintParamSchema = z.object({ jobId: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/) });
/** An org key leaves `orgId` out and reads its own org's jobs. */
export const BulkPrintQuerySchema = z.object({ orgId: IdSchema.optional() });
/** `order=reverse` puts the tickets of a part last to first, for a printer that stacks its output face up. */
export const BulkPrintPdfQuerySchema = BulkPrintQuerySchema.extend({
  /** Left out, every part in one PDF, as before parts existed. */
  part: z.coerce.number().int().min(1).optional(),
  order: z.enum(['same', 'reverse']).default('same'),
});

/** Card sizes print one face per PDF. Other sizes ignore both. */
export const PrintPdfQuerySchema = z.object({
  face: z.enum(PRINT_FACES).default('all'),
  turn: z.enum(PRINT_TURNS).default('0'),
});
