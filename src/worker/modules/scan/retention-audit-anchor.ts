// The newest signed checkpoint's head, written to R2 under the receipt lock (`retention/receipts/`, see
// docs/operations.md), where a D1 writer cannot reach it. A run starts only from that head or a checkpoint after
// it, so a rollback, a deleted newest checkpoint or a wiped table is reported. One immutable object per
// checkpoint, keyed so the newest lists first.
import { z } from 'zod';
import { SCAN_RETENTION_AUDIT_COPY } from '../../../shared/copy/scan-retention-audit.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { emailPlatformAdmins } from '../identities/alerts.ts';
import { type CheckpointRow, checkpointById, checkpointCount } from './repo-retention-audit.ts';
import { CHECKPOINT_STALE_MS } from './retention-audit-job.ts';
import { checkpointFlags } from './retention-seal.ts';

export const ANCHOR_PREFIX = 'retention/receipts/platform/scan-audit/';
const TOP = 10 ** 15;
const inverse = (v: number) => String(TOP - v).padStart(16, '0');

/** Newest `at` first, then the most checkpoints before it. */
export const anchorKey = (c: CheckpointRow): string =>
  `${ANCHOR_PREFIX}${inverse(c.at)}-${inverse(c.prior)}-${c.id}.json`;

const n = z.number().int();
const STORED = z.object({
  id: z.string(),
  at: n,
  max_seq: n,
  purge_n: n,
  sealed: n,
  prior: n,
  orphans: n,
  findings: n,
  digest: z.string(),
  flagged: z.string(),
  mac: z.string(),
});

/** Records a checkpoint as the head. A failed put is logged; the next run re-puts its base. */
export async function writeAnchor(ctx: ServiceContext, c: CheckpointRow): Promise<void> {
  try {
    await ctx.env.BUCKET.put(anchorKey(c), JSON.stringify(c), {
      httpMetadata: { contentType: 'application/json' },
    });
  } catch (error) {
    ctx.log.error('scan.retention_anchor_write_failed', {
      code: 'SCAN_RETENTION_ANCHOR_WRITE_FAILED',
      error,
    });
  }
}

const STARTED_PREFIX = 'retention/receipts/platform/scan-audit-started/';

/** When the audit first started with nothing to start from, or null before that. Kept beside the heads. */
async function auditStarted(ctx: ServiceContext): Promise<number | null> {
  const listed = await ctx.env.BUCKET.list({ prefix: STARTED_PREFIX, limit: 1 });
  const at = Number(listed.objects[0]?.key.slice(STARTED_PREFIX.length, -'.json'.length));
  return Number.isSafeInteger(at) ? at : null;
}

/** Records the audit's first start, so a first run that never finishes still goes stale. False when the put fails. */
async function markAuditStarted(ctx: ServiceContext, at: number): Promise<boolean> {
  try {
    await ctx.env.BUCKET.put(`${STARTED_PREFIX}${String(at).padStart(16, '0')}.json`, '{}', {
      httpMetadata: { contentType: 'application/json' },
    });
    return true;
  } catch (error) {
    ctx.log.error('scan.retention_anchor_write_failed', {
      code: 'SCAN_RETENTION_ANCHOR_WRITE_FAILED',
      error,
    });
    return false;
  }
}

/**
 * For a day with no verified checkpoint: `bootstrap` when the audit has never finished and this is its first
 * start (recorded), the first start's time when it began but never finished, or null when it finished before or
 * R2 cannot say, so staleness runs from the oldest seal.
 */
export async function firstStart(
  ctx: ServiceContext,
  now: number,
): Promise<number | 'bootstrap' | null> {
  if ((await checkpointCount(ctx.env.DB)) > 0) return null;
  try {
    if ((await readAnchor(ctx)) !== null) return null;
    const started = await auditStarted(ctx);
    if (started !== null) return started;
  } catch (error) {
    ctx.log.error('scan.retention_anchor_read_failed', {
      code: 'SCAN_RETENTION_ANCHOR_READ_FAILED',
      error,
    });
    return null;
  }
  return (await markAuditStarted(ctx, now)) ? 'bootstrap' : null;
}

/** The newest head, `invalid` when it does not parse or its signature fails, null when none was ever written. */
export async function readAnchor(ctx: ServiceContext): Promise<CheckpointRow | 'invalid' | null> {
  const listed = await ctx.env.BUCKET.list({ prefix: ANCHOR_PREFIX, limit: 1 });
  const key = listed.objects[0]?.key;
  if (key === undefined) return null;
  const object = await ctx.env.BUCKET.get(key);
  if (!object) return 'invalid';
  let raw: unknown;
  try {
    raw = JSON.parse(await object.text());
  } catch {
    return 'invalid';
  }
  const parsed = STORED.safeParse(raw);
  if (!parsed.success || anchorKey(parsed.data) !== key) return 'invalid';
  return (await checkpointFlags(ctx.env, parsed.data)) ? parsed.data : 'invalid';
}

type Broken = 'invalid' | 'missing' | 'older' | 'forked' | 'missing-head' | 'stale-head';

/** Why `base` is neither the head nor after it, or null when it is one of them. */
async function lineage(
  ctx: ServiceContext,
  head: CheckpointRow,
  base: CheckpointRow | null,
): Promise<Broken | null> {
  if (base === null) return 'missing';
  if (base.id === head.id) return base.mac === head.mac ? null : 'forked';
  if (base.at < head.at || base.prior < head.prior || base.max_seq < head.max_seq) return 'older';
  if (base.prior === head.prior || base.purge_n < head.purge_n) return 'forked';
  // Checkpoints are never deleted, so the head is still in D1 under a base that came after it.
  return (await checkpointById(ctx.env.DB, head.id))?.mac === head.mac ? null : 'forked';
}

/**
 * Checks the run's base against the head outside D1. No head is the first run: logged at warn and the base, if
 * any, becomes the head. A base after the head becomes the head (an earlier put failed). Anything else is a
 * finding, logged and mailed once: the run goes on from the base and its checkpoint becomes the head.
 */
export async function checkAnchor(ctx: ServiceContext, base: CheckpointRow | null): Promise<void> {
  const head = await readAnchor(ctx);
  if (head === null && !base && (await checkpointCount(ctx.env.DB)) === 0) {
    ctx.log.warn('scan.retention_anchor_bootstrap', {
      code: 'SCAN_RETENTION_BOOTSTRAP',
      base: null,
    });
    return;
  }
  let broken: Broken | null;
  if (head === null) broken = 'missing-head';
  else if (head === 'invalid') broken = 'invalid';
  else broken = await lineage(ctx, head, base);
  // A head far behind its base means puts have been failing: the anchor no longer covers the newer checkpoints.
  if (
    broken === null &&
    base &&
    head &&
    head !== 'invalid' &&
    base.at - head.at > CHECKPOINT_STALE_MS
  )
    broken = 'stale-head';
  const heals = broken === null || broken === 'missing-head' || broken === 'stale-head';
  if (base && heals && (head === null || head === 'invalid' || base.id !== head.id))
    await writeAnchor(ctx, base);
  if (broken === null) return;
  ctx.log.error('scan.retention_anchor_broken', {
    code: 'SCAN_RETENTION_ANCHOR',
    reason: broken,
    head: head === null || head === 'invalid' ? null : head.id,
    base: base?.id ?? null,
  });
  await emailPlatformAdmins(
    ctx,
    SCAN_RETENTION_AUDIT_COPY.anchorSubject,
    SCAN_RETENTION_AUDIT_COPY.anchorBody(broken),
  );
}
