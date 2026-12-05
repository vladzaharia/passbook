// The end of a scan retention audit run: one snapshot compared with the last signed checkpoint. Only the purges
// written since that checkpoint are read, and only their signed sequences explain a seal that left. The walk's
// keyed sum of the seals at or below the checkpoint's mark must equal the checkpoint's. Every run signs a
// checkpoint, findings or not, so a finding is mailed once and the next run starts from it.
import { SCAN_RETENTION_AUDIT_COPY } from '../../../shared/copy/scan-retention-audit.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { emailPlatformAdmins } from '../identities/alerts.ts';
import {
  type CheckpointRow,
  checkpointCandidates,
  insertCheckpoint,
  type PurgeRow,
  purgesIn,
  retentionSnapshot,
} from './repo-retention-audit.ts';
import { writeAnchor } from './retention-audit-anchor.ts';
import { type AuditBase, type AuditTally, FOUND_CAP } from './retention-audit-job.ts';
import {
  addDigest,
  checkpointFlags,
  jsonList,
  signCheckpoint,
  verifyPurge,
  ZERO_DIGEST,
} from './retention-seal.ts';

const CANDIDATES = 50;
/** Unsigned checkpoint rows a lookup pages past before it gives up (and the run reports them all). */
const CANDIDATE_PAGES = 20;
const PURGE_PAGE = 200;

export const EMPTY_TALLY: AuditTally = {
  gaps: 0,
  mismatched: 0,
  forged: 0,
  hidden: 0,
  live: 0,
  rows: 0,
  found: [],
  below: ZERO_DIGEST,
  above: ZERO_DIGEST,
  taken: ZERO_DIGEST,
};

const isInt = (v: unknown): v is number => Number.isInteger(v);

/**
 * The newest checkpoint whose signature holds and whose time has come. Rows that fail are paged past, up to
 * `CANDIDATE_PAGES`, so unsigned rows can delay the lookup but not hide a real checkpoint behind a fixed window.
 */
export async function verifiedCheckpoint(
  ctx: ServiceContext,
): Promise<{ row: CheckpointRow; flagged: Set<string> } | null> {
  let from: CheckpointRow | null = null;
  for (let page = 0; page < CANDIDATE_PAGES; page++) {
    const rows = await checkpointCandidates(ctx.env.DB, ctx.clock.now(), from, CANDIDATES);
    for (const c of rows) {
      const flagged = await checkpointFlags(ctx.env, c);
      if (flagged) return { row: c, flagged };
    }
    if (rows.length < CANDIDATES) return null;
    from = rows.at(-1) ?? null;
  }
  return null;
}

/**
 * The sequences the purges in (after, upTo] sign for, by purge. A purge counts as bad when its signature or its
 * window fails, when its purged rows are not exactly its signed sequences, or when it signs a sequence another
 * purge did; a number missing from the range counts too, since purges are numbered gaplessly.
 */
async function signedPurges(
  ctx: ServiceContext,
  after: number,
  upTo: number,
): Promise<{ purges: { n: number; seqs: number[] }[]; bad: number }> {
  const purges: { n: number; seqs: number[] }[] = [];
  const seen = new Set<number>();
  let bad = 0;
  let read = 0;
  for (let from = after; from < upTo; ) {
    const page: PurgeRow[] = await purgesIn(ctx.env.DB, from, upTo, PURGE_PAGE);
    if (page.length === 0) break;
    read += page.length;
    for (const p of page) {
      const seqs = jsonList(p.seqs, isInt);
      const ok =
        seqs !== null &&
        new Set(seqs).size === seqs.length &&
        seqs.every((n) => !seen.has(n)) &&
        p.rows === seqs.length &&
        p.strays === 0 &&
        (p.mode === 'test' || !p.receipt_id.startsWith('test-window:')) &&
        (await verifyPurge(
          ctx.env,
          {
            id: p.id,
            orgId: p.org_id,
            mode: p.mode,
            cutoff: p.cutoff,
            seqs,
            receiptId: p.receipt_id,
          },
          p.mac,
        ));
      if (ok) {
        for (const n of seqs) seen.add(n);
        purges.push({ n: p.n, seqs });
      } else bad++;
    }
    from = page.at(-1)?.n ?? upTo;
  }
  return { purges, bad: bad + Math.max(0, upTo - after - read) };
}

/** Where a run stands: the checkpoint it compares with, and the marks it read when it started. */
export interface AuditRun {
  runId: string;
  base: AuditBase | null;
  upTo: number;
  top: number;
}

/**
 * Compares the seals now with the base checkpoint: the high-water mark never falls; the walk's sum of the seals
 * at or below the old mark equals the checkpoint's; every seal at or below the old mark is still here or left
 * under a new signed purge; every sequence up to `upTo` above it is a live seal or one a new purge took. Then
 * counts checkpoint rows nobody signed, new proofs with no seal, and the walk's findings. A run whose base is no
 * longer the newest checkpoint (another run finished first) stops without a verdict; one that finds no checkpoint
 * at all alerts and stops.
 */
export async function finishAudit(
  ctx: ServiceContext,
  tally: AuditTally,
  run: AuditRun,
): Promise<{ ok: boolean; tally: AuditTally }> {
  const t = { ...tally };
  const prev = await verifiedCheckpoint(ctx);
  const was = prev?.row;
  // A later run's checkpoint is newer than the base; no checkpoint at all means the base went.
  if (!was && run.base) {
    ctx.log.error('scan.retention_audit_base_lost', {
      code: 'SCAN_RETENTION_BASE_LOST',
      runId: run.runId,
    });
    await emailPlatformAdmins(
      ctx,
      SCAN_RETENTION_AUDIT_COPY.baseLostSubject,
      SCAN_RETENTION_AUDIT_COPY.baseLostBody,
    );
    return { ok: false, tally: t };
  }
  if ((was?.id ?? null) !== (run.base?.id ?? null)) {
    ctx.log.info('scan.retention_audit_superseded', { runId: run.runId });
    return { ok: true, tally: t };
  }
  const oldMax = was?.max_seq ?? 0;
  const snap = await retentionSnapshot(ctx.env.DB, oldMax, run.upTo);
  const { purges, bad } = await signedPurges(ctx, was?.purge_n ?? 0, snap.purgeN);
  const seqs = purges.flatMap((p) => p.seqs);
  const left = seqs.filter((n) => n <= oldMax).length;
  const takenAbove = seqs.filter((n) => n > oldMax && n <= run.upTo).length;
  // Seals a purge took after the run started were live at its marks, which the checkpoint records.
  const lateTaken = purges
    .filter((p) => p.n > run.top)
    .flatMap((p) => p.seqs)
    .filter((n) => n <= run.upTo).length;
  if (snap.maxSeq < run.upTo) t.gaps++;
  if (was && t.below !== was.digest) t.gaps++;
  t.gaps += Math.abs((was?.sealed ?? 0) - left - snap.below);
  t.gaps += Math.abs(run.upTo - oldMax - (snap.within - snap.below) - takenAbove);
  t.mismatched += bad;
  // Every checkpoint row counts the rows before it: one more row than the last says is a row nobody signed.
  t.mismatched += Math.abs(snap.checkpoints - (was ? was.prior + 1 : 0));
  t.mismatched += Math.max(0, snap.orphans - (was?.orphans ?? 0));
  const relative = t.gaps + t.mismatched - tally.gaps - tally.mismatched;
  const newRows =
    t.found.filter((k) => !prev?.flagged.has(k)).length + Math.max(0, t.rows - t.found.length);
  const fresh = relative + newRows;
  if (fresh > 0) {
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
  }
  const body = {
    id: run.runId,
    at: ctx.clock.now(),
    maxSeq: run.upTo,
    purgeN: run.top,
    sealed: snap.within + lateTaken,
    prior: snap.checkpoints,
    orphans: snap.orphans,
    findings: relative + t.rows,
    digest: addDigest(addDigest(t.below, t.above), t.taken, true),
    flagged: t.found.slice(0, FOUND_CAP),
  };
  const row = {
    id: body.id,
    at: body.at,
    max_seq: body.maxSeq,
    purge_n: body.purgeN,
    sealed: body.sealed,
    prior: body.prior,
    orphans: body.orphans,
    findings: body.findings,
    digest: body.digest,
    flagged: JSON.stringify(body.flagged),
    mac: await signCheckpoint(ctx.env, body),
  };
  const written = await insertCheckpoint(ctx.env.DB, row);
  // A redelivered message writes no head: the first delivery did, or the next run re-puts its base.
  if (written) await writeAnchor(ctx, row);
  if (written && fresh === 0)
    ctx.log.info('scan.retention_audit_ok', { sealed: t.live, maxSeq: run.upTo, known: t.rows });
  return { ok: fresh === 0, tally: t };
}
