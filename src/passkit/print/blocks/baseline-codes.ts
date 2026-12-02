/**
 * Stable codes for baseline refusals, notices and fork-merge conflicts (print designs 03 3.7).
 * Only `PAPER_BASELINE` (info) and the existing `PAPER_BLOCK_REGION` (warning) reach the console as
 * issues; the rest are refusals of an op or conflicts of a merge, and are not warnings.
 */
export const BASELINE_CODES = [
  /** info: the design's baseline for a stored region differs from the one it was stored from. */
  'PAPER_BASELINE',
  /** error: no baseline block has this id. */
  'PAPER_BASELINE_UNKNOWN',
  /** error: the baseline block is already in the list. */
  'PAPER_BASELINE_LIVE',
  /** error: the region is at its cap; remove a block first. */
  'PAPER_BASELINE_FULL',
  /** error: no block has this id in the region. */
  'PAPER_BASELINE_NOT_FOUND',
  /** error: more removed baseline blocks than a region records. */
  'PAPER_BASELINE_TOMBSTONES',
] as const;

export const BLOCK_MERGE_CODES = [
  /** One side edited a block the other removed. */
  'PAPER_BLOCK_MERGE_REMOVED',
  /** The same block id has a different kind on the two sides. */
  'PAPER_BLOCK_MERGE_KIND',
  /** Both sides added the same id with different content. */
  'PAPER_BLOCK_MERGE_ADD',
  /** Both sides edited the same field of a block differently. */
  'PAPER_BLOCK_MERGE_FIELD',
  /** Both sides reordered the blocks of a region differently. */
  'PAPER_BLOCK_MERGE_ORDER',
  /** The merged lists break a limit: a region over 8, 24 in all, or an id used twice. */
  'PAPER_BLOCK_MERGE_LIMIT',
] as const;

export type BaselineCode = (typeof BASELINE_CODES)[number];
export type BlockMergeCode = (typeof BLOCK_MERGE_CODES)[number];
