// The check behind the proof rows the door counts trust without verifying them. A daily chain of jobs walks the
// seals (`scan_retention_seals`) in order, 500 a message, and checks each against its proof and scan, and the
// latches for ones nothing explains. The last message compares the sequence with the last signed checkpoint
// (`retention-audit-finish.ts`). Any new finding is logged by count and mailed to the platform admins. It never repairs.
import { SCAN_RETENTION_AUDIT_COPY } from '../../../shared/copy/scan-retention-audit.ts';
import type { JobOf } from '../../jobs/types.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { emailPlatformAdmins } from '../identities/alerts.ts';
import { scanIdTime } from '../retention/seal-purge.ts';
import {
  type AuditRow,
  oldestSealScanId,
  sealChunk,
  sealSequenceMax,
} from './repo-retention-audit.ts';
import { proofAndScanOf } from './repo-scan-retention.ts';
import {
  type AuditTally,
  EMPTY_TALLY,
  FOUND_CAP,
  finishAudit,
  verifiedCheckpoint,
} from './retention-audit-finish.ts';
import { verifyScanRetentionProof } from './scan-retention-proof.ts';

export const AUDIT_CHUNK = 500;

export const CHECKPOINT_STALE_MS = 2 * 86_400_000;

/**
 * Daily hook: alerts when the newest checkpoint whose signature holds is over two days old, or when there is
 * none and the oldest seal is (a chain that stopped, or a run that never came), then starts the chain.
 */
export async function dailyRetentionAudit(ctx: ServiceContext): Promise<void> {
  const now = ctx.clock.now();
  const prev = await verifiedCheckpoint(ctx);
  let since = prev?.row.at;
  if (!prev) {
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
 * or quarantine nothing explains, a sequence a purge already took. True when the seal has any finding.
 */
async function checkRow(ctx: ServiceContext, row: AuditRow, t: AuditTally): Promise<boolean> {
  t.live++;
  if (row.replayed === 1) t.gaps++;
  if ((row.proofScanId as string | null) === null) {
    t.mismatched++;
    return true;
  }
  if (
    row.mac !== row.sealMac ||
    row.proofOrgId !== row.sealOrgId ||
    row.proofMode !== row.sealMode
  ) {
    t.mismatched++;
    return true;
  }
  const latched = row.excluded === 1 || row.invalidated === 1 || row.occupancyInvalidated === 1;
  const { proof, scan } = proofAndScanOf(row);
  // The signature leaves the latches out, and verification takes a proof with both clear: a latched one is checked as signed.
  const verified =
    (row.id as string | null) !== null &&
    (await verifyScanRetentionProof(ctx.env, { ...proof, excluded: 0, invalidated: 0 }, scan));
  if (!verified && !latched) {
    t.forged++;
    return true;
  }
  // A pass move changes a scan and latches its proof on purpose, and so does a quarantine. A proof the door
  // counts read through a retained gate has neither, and an occupancy latch keeps a scan out of the gates it
  // would be captured into: any other latch lowers a count.
  const hidden =
    row.badQuarantine === 1 ||
    (row.retained === 1 && latched) ||
    (latched && row.quarantined === 0 && row.moved === 0);
  if (hidden) t.hidden++;
  return hidden || row.replayed === 1;
}

/** Checks the seals after `after`, up to 500. Returns where the next message resumes, null at the end. */
export async function auditChunk(
  ctx: ServiceContext,
  after: number,
  upTo: number,
  tally: AuditTally,
  size = AUDIT_CHUNK,
): Promise<{ next: number | null; tally: AuditTally }> {
  const t = { ...tally, found: [...tally.found] };
  const rows = await sealChunk(ctx.env.DB, after, upTo, size);
  for (const row of rows) {
    if (!(await checkRow(ctx, row, t))) continue;
    t.rows++;
    if (t.found.length < FOUND_CAP) t.found.push(row.seq);
  }
  const end = rows.length < size ? upTo : (rows.at(-1)?.seq ?? upTo);
  return { next: end >= upTo ? null : end, tally: t };
}

/** One chunk, then the next queued: no message runs long. */
export async function handleScanRetentionAudit(
  job: JobOf<'scan.retention_audit'>,
  ctx: ServiceContext,
  size = AUDIT_CHUNK,
): Promise<void> {
  const upTo = job.upTo ?? (await sealSequenceMax(ctx.env.DB));
  const tally = { ...EMPTY_TALLY, ...job.tally };
  const { next, tally: t } = await auditChunk(ctx, job.after, upTo, tally, size);
  const runId = job.runId ?? ctx.ids.id();
  if (next === null) await finishAudit(ctx, t, runId);
  else
    await ctx.env.JOBS.send({ kind: 'scan.retention_audit', after: next, upTo, tally: t, runId });
}
