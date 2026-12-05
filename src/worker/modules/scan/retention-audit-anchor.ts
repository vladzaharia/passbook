// The newest signed checkpoint's head, written to R2 under the receipt lock (`retention/receipts/`, see
// docs/operations.md), where a D1 writer cannot reach it. A run starts only from that head or a checkpoint after
// it, so a rollback, a deleted newest checkpoint or a wiped table is reported. One immutable object per
// checkpoint, keyed so the newest lists first.
import { z } from 'zod';
import { SCAN_RETENTION_AUDIT_COPY } from '../../../shared/copy/scan-retention-audit.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { emailPlatformAdmins } from '../identities/alerts.ts';
import { type CheckpointRow, checkpointById } from './repo-retention-audit.ts';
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
export async function auditStarted(ctx: ServiceContext): Promise<number | null> {
  const listed = await ctx.env.BUCKET.list({ prefix: STARTED_PREFIX, limit: 1 });
  const at = Number(listed.objects[0]?.key.slice(STARTED_PREFIX.length, -'.json'.length));
  return Number.isSafeInteger(at) ? at : null;
}

/** Records the audit's first start, so a first run that never finishes still goes stale. */
export async function markAuditStarted(ctx: ServiceContext, at: number): Promise<void> {
  try {
    await ctx.env.BUCKET.put(`${STARTED_PREFIX}${String(at).padStart(16, '0')}.json`, '{}', {
      httpMetadata: { contentType: 'application/json' },
    });
  } catch (error) {
    ctx.log.error('scan.retention_anchor_write_failed', {
      code: 'SCAN_RETENTION_ANCHOR_WRITE_FAILED',
      error,
    });
  }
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

type Broken = 'invalid' | 'missing' | 'older' | 'forked';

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
  if (head === null) {
    ctx.log.warn('scan.retention_anchor_bootstrap', {
      code: 'SCAN_RETENTION_BOOTSTRAP',
      base: base?.id ?? null,
    });
    if (base) await writeAnchor(ctx, base);
    return;
  }
  const broken = head === 'invalid' ? 'invalid' : await lineage(ctx, head, base);
  if (broken === null) {
    if (base && head !== 'invalid' && base.id !== head.id) await writeAnchor(ctx, base);
    return;
  }
  ctx.log.error('scan.retention_anchor_broken', {
    code: 'SCAN_RETENTION_ANCHOR',
    reason: broken,
    head: head === 'invalid' ? null : head.id,
    base: base?.id ?? null,
  });
  await emailPlatformAdmins(
    ctx,
    SCAN_RETENTION_AUDIT_COPY.anchorSubject,
    SCAN_RETENTION_AUDIT_COPY.anchorBody(broken),
  );
}
