// The check behind the proof rows the door counts trust without verifying them. A daily chain of jobs walks the
// seals (`scan_retention_seals`) in order, 500 a message, and checks each against its proof and scan, and the
// latches for ones nothing explains. The last message compares the sequence with the last signed checkpoint
// (`retention-audit-finish.ts`). Any new finding is logged by count and mailed to the platform admins. It never repairs.
import { SCAN_RETENTION_AUDIT_COPY } from '../../../shared/copy/scan-retention-audit.ts';
import type { JobOf } from '../../jobs/types.ts';
import { AppError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { emailPlatformAdmins } from '../identities/alerts.ts';
import { scanIdTime } from '../retention/seal-purge.ts';
import {
  type AuditRow,
  checkpointCount,
  oldestSealScanId,
  runMarks,
  sealChunk,
} from './repo-retention-audit.ts';
import { proofAndScanOf } from './repo-scan-retention.ts';
import {
  auditStarted,
  checkAnchor,
  markAuditStarted,
  readAnchor,
} from './retention-audit-anchor.ts';
import {
  type AuditRun,
  EMPTY_TALLY,
  finishAudit,
  verifiedCheckpoint,
} from './retention-audit-finish.ts';
import { type AuditTally, FOUND_CAP } from './retention-audit-job.ts';
import { checkRetentionTriggers } from './retention-audit-triggers.ts';
import { addDigest, sealHash, ZERO_DIGEST } from './retention-seal.ts';
import { verifyScanRetentionProof } from './scan-retention-proof.ts';

export const AUDIT_CHUNK = 500;

export const CHECKPOINT_STALE_MS = 2 * 86_400_000;

/**
 * Daily hook, first of the daily hooks so the query budget never skips it: alerts when the newest checkpoint
 * whose signature holds is over two days old, or when there is none and the oldest seal is (a chain that
 * stopped, or a run that never came), then starts the chain. With no checkpoint row and no head kept outside D1
 * the audit has never finished: its first start warns and mails nothing, and staleness runs from that start. Without the audit's key nothing can be checked,
 * and that is alerted in its place.
 */
export async function dailyRetentionAudit(ctx: ServiceContext): Promise<void> {
  const now = ctx.clock.now();
  try {
    await sealHash(ctx.env, { seq: 0, scanId: '', proofMac: ZERO_DIGEST, orgId: '', mode: '' });
  } catch (error) {
    if (!(error instanceof AppError && error.code === 'MAC_ROOT_UNAVAILABLE')) throw error;
    ctx.log.error('scan.retention_audit_key_missing', { code: 'SCAN_RETENTION_KEY_MISSING' });
    await emailPlatformAdmins(
      ctx,
      SCAN_RETENTION_AUDIT_COPY.keySubject,
      SCAN_RETENTION_AUDIT_COPY.keyBody,
    );
    return;
  }
  const prev = await verifiedCheckpoint(ctx);
  let since = prev?.row.at;
  // No checkpoint row and no head outside D1: the audit has never finished. The first start warns; after that,
  // staleness runs from it.
  if (!prev && (await readAnchor(ctx)) === null && (await checkpointCount(ctx.env.DB)) === 0) {
    since = (await auditStarted(ctx)) ?? undefined;
    if (since === undefined) {
      ctx.log.warn('scan.retention_audit_bootstrap', { code: 'SCAN_RETENTION_BOOTSTRAP' });
      await markAuditStarted(ctx, now);
    }
  } else if (!prev) {
    const oldest = await oldestSealScanId(ctx.env.DB);
    since = oldest === null ? undefined : (scanIdTime(oldest) ?? 0);
  }
  if (since !== undefined && now - since > CHECKPOINT_STALE_MS) {
    ctx.log.error('scan.retention_audit_stale', {
      code: 'SCAN_RETENTION_STALE',
      lastAt: prev?.row.at ?? null,
    });
    await emailPlatformAdmins(
      ctx,
      SCAN_RETENTION_AUDIT_COPY.staleSubject,
      SCAN_RETENTION_AUDIT_COPY.staleBody,
    );
  }
  await ctx.env.JOBS.send({ kind: 'scan.retention_audit', after: 0, runId: ctx.ids.id() });
}

/**
 * One seal against its proof and scan: a missing or different proof, a proof that fails its signature, a latch
 * or quarantine nothing explains, a sequence a purge already took. Returns the kinds of finding, none when clean.
 */
async function checkRow(ctx: ServiceContext, row: AuditRow, t: AuditTally): Promise<string[]> {
  t.live++;
  const kinds: string[] = [];
  if (row.replayed === 1) {
    t.gaps++;
    kinds.push('replayed');
  }
  if ((row.proofScanId as string | null) === null) {
    t.mismatched++;
    return [...kinds, 'missing'];
  }
  if (
    row.mac !== row.sealMac ||
    row.proofOrgId !== row.sealOrgId ||
    row.proofMode !== row.sealMode
  ) {
    t.mismatched++;
    return [...kinds, 'diff'];
  }
  const latched = row.excluded === 1 || row.invalidated === 1 || row.occupancyInvalidated === 1;
  const { proof, scan } = proofAndScanOf(row);
  // The signature leaves the latches out, and verification takes a proof with both clear: a latched one is checked as signed.
  const verified =
    (row.id as string | null) !== null &&
    (await verifyScanRetentionProof(ctx.env, { ...proof, excluded: 0, invalidated: 0 }, scan));
  if (!verified && !latched) {
    t.forged++;
    return [...kinds, 'forged'];
  }
  // A pass move changes a scan and latches its proof on purpose, and so does a quarantine. A proof the door
  // counts read through a retained gate has neither, and an occupancy latch keeps a scan out of the gates it
  // would be captured into: any other latch lowers a count.
  const hidden =
    row.badQuarantine === 1 ||
    (row.retained === 1 && latched) ||
    (latched && row.quarantined === 0 && row.moved === 0);
  if (hidden) {
    t.hidden++;
    // The key carries the row's hash, so a later rewrite of a scan already flagged is reported again.
    const latches = [
      row.quarantined,
      row.moved,
      row.retained,
      row.badQuarantine,
      row.occupancyInvalidated,
    ];
    kinds.push(`hidden:${(await sha256Hex(JSON.stringify([proof, scan, latches]))).slice(0, 8)}`);
  }
  return kinds;
}

/**
 * Checks the seals after `after`, up to 500, and adds each seal's keyed hash to the run's sums; a seal a purge
 * newer than the base took counts through its purged row, so the sums don't depend on when a chunk ran.
 * Returns where the next message resumes, null at the end.
 */
export async function auditChunk(
  ctx: ServiceContext,
  after: number,
  run: Omit<AuditRun, 'runId'>,
  tally: AuditTally,
  size = AUDIT_CHUNK,
): Promise<{ next: number | null; tally: AuditTally }> {
  const t = { ...tally, found: [...tally.found] };
  const oldMax = run.base?.maxSeq ?? 0;
  const add = (seq: number, h: string) => {
    if (seq <= oldMax) t.below = addDigest(t.below, h);
    else t.above = addDigest(t.above, h);
  };
  const { rows, purged } = await sealChunk(
    ctx.env.DB,
    after,
    run.upTo,
    size,
    run.base?.purgeN ?? 0,
  );
  for (const row of rows) {
    const seal = { seq: row.seq, scanId: row.sealScanId, proofMac: row.sealMac };
    add(row.seq, await sealHash(ctx.env, { ...seal, orgId: row.sealOrgId, mode: row.sealMode }));
    for (const kind of await checkRow(ctx, row, t)) {
      t.rows++;
      if (t.found.length < FOUND_CAP) t.found.push(`${row.seq}:${kind}`);
    }
  }
  for (const p of purged) {
    add(p.seq, p.h);
    if (p.n <= run.top) t.taken = addDigest(t.taken, p.h);
  }
  const end = rows.length < size ? run.upTo : (rows.at(-1)?.seq ?? run.upTo);
  return { next: end >= run.upTo ? null : end, tally: t };
}

/**
 * The base checkpoint and the marks a run starts from; the walk covers every sequence up to the base's too. The
 * triggers are checked first, and the base against the head kept outside D1.
 */
export async function startRun(ctx: ServiceContext): Promise<Omit<AuditRun, 'runId'>> {
  await checkRetentionTriggers(ctx);
  const prev = await verifiedCheckpoint(ctx);
  await checkAnchor(ctx, prev?.row ?? null);
  const marks = await runMarks(ctx.env.DB);
  const base = prev
    ? { id: prev.row.id, maxSeq: prev.row.max_seq, purgeN: prev.row.purge_n }
    : null;
  return { base, upTo: Math.max(marks.maxSeq, base?.maxSeq ?? 0), top: marks.purgeN };
}

/** One chunk, then the next queued: no message runs long. */
export async function handleScanRetentionAudit(
  job: JobOf<'scan.retention_audit'>,
  ctx: ServiceContext,
  size = AUDIT_CHUNK,
): Promise<void> {
  const run =
    job.upTo !== undefined && job.top !== undefined && job.base !== undefined
      ? { base: job.base, upTo: job.upTo, top: job.top }
      : await startRun(ctx);
  const tally = { ...EMPTY_TALLY, ...job.tally };
  const { next, tally: t } = await auditChunk(ctx, job.after, run, tally, size);
  const runId = job.runId ?? ctx.ids.id();
  if (next === null) await finishAudit(ctx, t, { ...run, runId });
  else
    await ctx.env.JOBS.send({ kind: 'scan.retention_audit', after: next, ...run, tally: t, runId });
}
