// The check behind the proof rows the door counts trust without verifying them. A daily chain of jobs walks the
// seals (`scan_retention_seals`) in order, 500 a message, and checks each against its proof and scan, the
// sequence for gaps a signed purge doesn't explain, and the latches for ones nothing explains. A clean pass
// writes a signed checkpoint; any finding is logged by count and mailed to the platform admins. It never repairs.
import { SCAN_RETENTION_AUDIT_COPY } from '../../../shared/copy/scan-retention-audit.ts';
import type { JobOf } from '../../jobs/types.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { emailPlatformAdmins } from '../identities/alerts.ts';
import {
  type AuditRow,
  insertCheckpoint,
  latestCheckpoint,
  type PurgeRow,
  proofsWithoutSeal,
  purgedIn,
  retentionTotals,
  sealChunk,
  sealSequenceMax,
} from './repo-retention-audit.ts';
import { proofAndScanOf } from './repo-scan-retention.ts';
import { signCheckpoint, verifyCheckpoint, verifyPurge } from './retention-seal.ts';
import { verifyScanRetentionProof } from './scan-retention-proof.ts';

export const AUDIT_CHUNK = 500;

export interface AuditTally {
  gaps: number;
  mismatched: number;
  forged: number;
  hidden: number;
  live: number;
}
export const EMPTY_TALLY: AuditTally = { gaps: 0, mismatched: 0, forged: 0, hidden: 0, live: 0 };

export const CHECKPOINT_STALE_MS = 2 * 86_400_000;

/**
 * Daily hook: alerts when the newest checkpoint is over two days old (a chain that stopped, or a run that
 * never came), then starts the chain.
 */
export async function dailyRetentionAudit(ctx: ServiceContext): Promise<void> {
  const prev = await latestCheckpoint(ctx.env.DB);
  if (prev && ctx.clock.now() - prev.at > CHECKPOINT_STALE_MS) {
    ctx.log.error('scan.retention_audit_stale', { code: 'SCAN_RETENTION_STALE', lastAt: prev.at });
    await emailPlatformAdmins(
      ctx,
      SCAN_RETENTION_AUDIT_COPY.staleSubject,
      SCAN_RETENTION_AUDIT_COPY.staleBody,
    );
  }
  await ctx.env.JOBS.send({ kind: 'scan.retention_audit', after: 0, runId: ctx.ids.id() });
}

/** The sequence list of a purge whose signature holds; null for a forged or unreadable one. */
async function signedSeqs(ctx: ServiceContext, p: PurgeRow): Promise<Set<number> | null> {
  let list: unknown;
  try {
    list = JSON.parse(p.seqs);
  } catch {
    return null;
  }
  if (!Array.isArray(list) || !list.every((n) => Number.isInteger(n))) return null;
  const ok = await verifyPurge(
    ctx.env,
    { orgId: p.org_id, mode: p.mode, seqs: list as number[], receiptId: p.receipt_id },
    p.mac,
  );
  return ok ? new Set(list as number[]) : null;
}

/**
 * The purged sequences in range that a signed purge names. A forged purge counts once as a mismatch, and so does
 * a purged row its purge does not name.
 */
async function verifiedPurged(
  ctx: ServiceContext,
  rows: readonly PurgeRow[],
): Promise<{ seqs: Set<number>; bad: number }> {
  const seqs = new Set<number>();
  const verdicts = new Map<string, Set<number> | null>();
  let bad = 0;
  for (const p of rows) {
    if (!verdicts.has(p.id)) {
      const named = await signedSeqs(ctx, p);
      verdicts.set(p.id, named);
      if (named === null) bad++;
    }
    const named = verdicts.get(p.id);
    if (!named) continue;
    if (named.has(p.seq)) seqs.add(p.seq);
    else bad++;
  }
  return { seqs, bad };
}

/** One row against its seal: a missing or different proof, a proof that fails its signature, a latch nothing explains. */
async function checkRow(
  ctx: ServiceContext,
  row: AuditRow,
  purged: ReadonlySet<number>,
  t: AuditTally,
): Promise<void> {
  t.live++;
  if (row.badQuarantine === 1) t.hidden++;
  if ((row.proofScanId as string | null) === null) {
    if (!purged.has(row.seq) && row.orgPurged === 0) t.mismatched++;
    return;
  }
  if (
    row.mac !== row.sealMac ||
    row.proofOrgId !== row.sealOrgId ||
    row.proofMode !== row.sealMode
  ) {
    t.mismatched++;
    return;
  }
  const latched = row.excluded === 1 || row.invalidated === 1;
  const { proof, scan } = proofAndScanOf(row);
  // The signature leaves the latches out, and verification takes a proof with both clear: a latched one is checked as signed.
  const verified =
    (row.id as string | null) !== null &&
    (await verifyScanRetentionProof(ctx.env, { ...proof, excluded: 0, invalidated: 0 }, scan));
  // A pass move changes a scan and latches its proof on purpose; any other change to a latched scan is a hide.
  if (!verified) {
    if (!latched) t.forged++;
    else if (row.moved === 0 && row.quarantined === 0) t.hidden++;
    return;
  }
  if (latched && row.quarantined === 0 && row.moved === 0) t.hidden++;
}

/** Checks the seals after `after`, up to 500, and the sequence between them. Returns where the next message resumes, null at the end. */
export async function auditChunk(
  ctx: ServiceContext,
  after: number,
  upTo: number,
  tally: AuditTally,
  size = AUDIT_CHUNK,
): Promise<{ next: number | null; tally: AuditTally }> {
  const t = { ...tally };
  const rows = await sealChunk(ctx.env.DB, after, upTo, size);
  const end = rows.length < size ? upTo : (rows.at(-1)?.seq ?? upTo);
  const { seqs: purged, bad } = await verifiedPurged(ctx, await purgedIn(ctx.env.DB, after, end));
  t.mismatched += bad;
  const present = new Set(rows.map((r) => r.seq));
  let explained = 0;
  for (const n of purged) if (n > after && n <= end && !present.has(n)) explained++;
  t.gaps += Math.max(0, end - after - present.size - explained);
  for (const row of rows) await checkRow(ctx, row, purged, t);
  return { next: end >= upTo ? null : end, tally: t };
}

/** The end of a pass: proofs no seal covers, the last checkpoint, then a new checkpoint or the alert. */
export async function finishAudit(
  ctx: ServiceContext,
  tally: AuditTally,
  upTo: number,
  runId: string = ctx.ids.id(),
): Promise<boolean> {
  const t = { ...tally };
  t.mismatched += await proofsWithoutSeal(ctx.env.DB);
  const prev = await latestCheckpoint(ctx.env.DB);
  if (prev) {
    const prevOk = await verifyCheckpoint(
      ctx.env,
      {
        at: prev.at,
        maxSeq: prev.max_seq,
        sealed: prev.sealed,
        purged: prev.purged,
        latched: prev.latched,
      },
      prev.mac,
    );
    if (!prevOk) t.mismatched++;
    if (prev.max_seq > upTo) t.gaps++;
  }
  if (t.gaps + t.mismatched + t.forged + t.hidden > 0) {
    ctx.log.error('scan.retention_audit_failed', {
      code: 'SCAN_RETENTION_TAMPER',
      gaps: t.gaps,
      mismatched: t.mismatched,
      forged: t.forged,
      hidden: t.hidden,
      sealed: t.live,
    });
    // A message delivered twice repeats this alert: the log line and the mail carry counts only, so a repeat is harmless.
    await emailPlatformAdmins(
      ctx,
      SCAN_RETENTION_AUDIT_COPY.subject,
      SCAN_RETENTION_AUDIT_COPY.body(t),
    );
    return false;
  }
  const totals = await retentionTotals(ctx.env.DB);
  const body = { at: ctx.clock.now(), maxSeq: upTo, ...totals };
  const written = await insertCheckpoint(ctx.env.DB, {
    id: runId,
    at: body.at,
    max_seq: body.maxSeq,
    sealed: body.sealed,
    purged: body.purged,
    latched: body.latched,
    mac: await signCheckpoint(ctx.env, body),
  });
  if (written) ctx.log.info('scan.retention_audit_ok', { sealed: t.live, maxSeq: upTo });
  return true;
}

/** One chunk, then the next queued: no message runs long. */
export async function handleScanRetentionAudit(
  job: JobOf<'scan.retention_audit'>,
  ctx: ServiceContext,
  size = AUDIT_CHUNK,
): Promise<void> {
  const upTo = job.upTo ?? (await sealSequenceMax(ctx.env.DB));
  const { next, tally } = await auditChunk(ctx, job.after, upTo, job.tally ?? EMPTY_TALLY, size);
  const runId = job.runId ?? ctx.ids.id();
  if (next === null) await finishAudit(ctx, tally, upTo, runId);
  else await ctx.env.JOBS.send({ kind: 'scan.retention_audit', after: next, upTo, tally, runId });
}
