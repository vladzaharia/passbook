/** Block limits and the shared field types (03 3.3, 3.9). Kinds are in `kinds.ts`, the union in `schema.ts`. */
import { z } from 'zod';
import { Id } from '../schema-base.ts';

export const BLOCK_REGIONS = ['lead', 'details', 'stub', 'info', 'cutout', 'foot'] as const;
export type BlockRegion = (typeof BLOCK_REGIONS)[number];
export const BlockRegionName = z.enum(BLOCK_REGIONS);

export const MAX_BLOCKS_PER_REGION = 8;
export const MAX_BLOCKS_PER_PRINT = 24;
/** Fitting honours this many `keep` blocks per print; a document may carry more, and the extras can be dropped. */
export const MAX_KEEP = 3;
export const MAX_BLOCK_TEXT = 500;
export const MAX_BLOCK_TITLE = 40;
export const MAX_TOMBSTONES = 16;

export const BLOCK_SIZES = ['xs', 's', 'm', 'l', 'xl'] as const;
export type BlockSize = (typeof BLOCK_SIZES)[number];
export const Size = z.enum(BLOCK_SIZES);
export const Align = z.enum(['left', 'center', 'right']);
export const EMPHASIS = ['plain', 'strong', 'accent', 'band'] as const;
export const Emphasis = z.enum(EMPHASIS);
export const Text = z.string().trim().min(1).max(MAX_BLOCK_TEXT);
export const Label = z.string().trim().min(1).max(MAX_BLOCK_TITLE);

export const common = {
  /** Addresses the block for ops and fit events; unique per print. */
  id: Id,
  /** The baseline block this was stored from (03 3.7). */
  from: Id.optional(),
  /** Hash of the baseline block's content when it was copied: untouched while the copy still hashes to it (not printed). */
  fromHash: z
    .string()
    .regex(/^[a-f0-9]{16}$/)
    .optional(),
  /** Fitting never drops a `keep` block. */
  keep: z.literal(true).optional(),
};

/** Three steps for the height of a `spacer`, `logo` or `image`. */
export const Height = z.enum(['s', 'm', 'l']);
export const MAX_LIST_LINES = 12;
export const MAX_COLUMN_PAIRS = 8;
export const MIN_COLUMN_PAIRS = 2;
export const MAX_CHIPS = 8;
/** The roles a `list` may read (03 3.3). */
export const LIST_ROLES = ['bring', 'items', 'help', 'sessions', 'stops', 'extras'] as const;
export const IMAGE_SLOTS = [
  'print-image-1',
  'print-image-2',
  'print-image-3',
  'print-image-4',
] as const;
export const MAX_IMAGES_PER_FACE = 2;
export const MAX_CODES_PER_FACE = 1;
