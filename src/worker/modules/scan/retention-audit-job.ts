import { z } from 'zod';

const count = z.number().int().nonnegative();
const digest = z.string().regex(/^[0-9a-f]{64}$/);

/** A run older than this is overdue: no checkpoint, or no head outside D1, that recent is an alert. */
export const CHECKPOINT_STALE_MS = 2 * 86_400_000;

/** Findings a checkpoint remembers by `<seq>:<kind>`, so the next run mails only new ones. */
export const FOUND_CAP = 1000;

const tally = z.object({
  gaps: count,
  mismatched: count,
  forged: count,
  hidden: count,
  live: count,
  /** Findings by seal and kind; `found` names the first `FOUND_CAP` of them. */
  rows: count,
  found: z.array(z.string().max(64)).max(FOUND_CAP),
  /** Keyed sums of the seals walked at or below the base checkpoint's `maxSeq`, above it, and taken by purges up to `top`. */
  below: digest,
  above: digest,
  taken: digest,
});
export type AuditTally = z.infer<typeof tally>;

/** The checkpoint a run compares with: its id and the marks the walk splits on. */
const base = z.object({ id: z.string().min(1), maxSeq: count, purgeN: count });
export type AuditBase = z.infer<typeof base>;

/**
 * One chunk of the daily scan retention audit. The first message reads `base`, `upTo` (the sequence mark) and
 * `top` (the purge mark); the rest carry them and the tally on; `runId` names the run's one checkpoint.
 */
export const RETENTION_AUDIT_JOB = z.object({
  kind: z.literal('scan.retention_audit'),
  after: count,
  upTo: count.optional(),
  top: count.optional(),
  base: base.nullable().optional(),
  runId: z.string().min(1).optional(),
  tally: tally.optional(),
});
