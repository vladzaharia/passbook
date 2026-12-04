// The end of a scan retention audit run: one snapshot compared with the last signed checkpoint. Only the purges
// written since that checkpoint are read, and only their signed sequences explain a seal that left. Every run
// signs a checkpoint, findings or not, so a finding is mailed once and the next run starts from it.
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
import { signCheckpoint, verifyCheckpoint, verifyPurge } from './retention-seal.ts';

/** Seals with a finding that a checkpoint remembers, so the next run mails only new ones. */
export const FOUND_CAP = 1000;
const CANDIDATES = 50;
const PURGE_PAGE = 200;

export interface AuditTally {
  gaps: number;
  mismatched: number;
  forged: number;
  hidden: number;
  live: number;
  /** Seals with any finding; `found` names the first `FOUND_CAP` of them. */
  rows: number;
  found: number[];
}
export const EMPTY_TALLY: AuditTally = {
  gaps: 0,
  mismatched: 0,
  forged: 0,
  hidden: 0,
  live: 0,
  rows: 0,
  found: [],
};

const intList = (text: string): number[] | null => {
  try {
    const list: unknown = JSON.parse(text);
    return Array.isArray(list) && list.every((n) => Number.isInteger(n))
      ? (list as number[])
      : null;
  } catch {
    return null;
  }
};

const bodyOf = (c: CheckpointRow, flagged: readonly number[]) => ({
  id: c.id,
  at: c.at,
  maxSeq: c.max_seq,
  purgeN: c.purge_n,
  sealed: c.sealed,
  prior: c.prior,
  orphans: c.orphans,
  findings: c.findings,
  flagged,
});

/** The newest checkpoint whose signature holds and whose time has come; rows that fail are skipped. */
export async function verifiedCheckpoint(
  ctx: ServiceContext,
): Promise<{ row: CheckpointRow; flagged: Set<number> } | null> {
  for (const c of await checkpointCandidates(ctx.env.DB, ctx.clock.now(), CANDIDATES)) {
    const flagged = intList(c.flagged);
    if (flagged && (await verifyCheckpoint(ctx.env, bodyOf(c, flagged), c.mac)))
      return { row: c, flagged: new Set(flagged) };
  }
  return null;
}

/** The sequences the purges in (after, upTo] sign for; a purge that fails its signature or its window counts as bad. */
async function signedPurges(
  ctx: ServiceContext,
  after: number,
  upTo: number,
): Promise<{ seqs: number[]; bad: number }> {
  const seqs: number[] = [];
  let bad = 0;
  for (let from = after; from < upTo; ) {
    const page: PurgeRow[] = await purgesIn(ctx.env.DB, from, upTo, PURGE_PAGE);
    if (page.length === 0) break;
    for (const p of page) {
      const list = intList(p.seqs);
      const ok =
        list !== null &&
        (p.mode === 'test' || !p.receipt_id.startsWith('test-window:')) &&
        (await verifyPurge(
          ctx.env,
          { orgId: p.org_id, mode: p.mode, cutoff: p.cutoff, seqs: list, receiptId: p.receipt_id },
          p.mac,
        ));
      if (ok) seqs.push(...list);
      else bad++;
    }
    from = page.at(-1)?.n ?? upTo;
  }
  return { seqs, bad };
}

/**
 * Compares the seals now with the last checkpoint: the high-water mark never falls; every seal at or below the
 * old mark is still here or left under a new signed purge; every sequence above it is a live seal or one a new
 * purge took. Then counts checkpoint rows nobody signed, new proofs with no seal, and the walk's findings.
 */
export async function finishAudit(
  ctx: ServiceContext,
  tally: AuditTally,
  runId: string = ctx.ids.id(),
): Promise<{ ok: boolean; tally: AuditTally }> {
  const t = { ...tally };
  const prev = await verifiedCheckpoint(ctx);
  const was = prev?.row;
  const oldMax = was?.max_seq ?? 0;
  const snap = await retentionSnapshot(ctx.env.DB, oldMax);
  const purged = await signedPurges(ctx, was?.purge_n ?? 0, snap.purgeN);
  const left = purged.seqs.filter((n) => n <= oldMax).length;
  const takenAbove = purged.seqs.filter((n) => n > oldMax && n <= snap.maxSeq).length;
  if (snap.maxSeq < oldMax) t.gaps++;
  t.gaps += Math.abs((was?.sealed ?? 0) - left - snap.below);
  t.gaps += Math.abs(Math.max(0, snap.maxSeq - oldMax) - (snap.total - snap.below) - takenAbove);
  t.mismatched += purged.bad;
  // Every checkpoint row counts the rows before it: one more row than the last says is a row nobody signed.
  t.mismatched += Math.abs(snap.checkpoints - (was ? was.prior + 1 : 0));
  t.mismatched += Math.max(0, snap.orphans - (was?.orphans ?? 0));
  const relative = t.gaps + t.mismatched - tally.gaps - tally.mismatched;
  const newRows =
    t.found.filter((n) => !prev?.flagged.has(n)).length + Math.max(0, t.rows - t.found.length);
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
    id: runId,
    at: ctx.clock.now(),
    maxSeq: snap.maxSeq,
    purgeN: snap.purgeN,
    sealed: snap.total,
    prior: snap.checkpoints,
    orphans: snap.orphans,
    findings: relative + t.rows,
    flagged: t.found.slice(0, FOUND_CAP),
  };
  const written = await insertCheckpoint(ctx.env.DB, {
    id: body.id,
    at: body.at,
    max_seq: body.maxSeq,
    purge_n: body.purgeN,
    sealed: body.sealed,
    prior: body.prior,
    orphans: body.orphans,
    findings: body.findings,
    flagged: JSON.stringify(body.flagged),
    mac: await signCheckpoint(ctx.env, body),
  });
  if (written && fresh === 0)
    ctx.log.info('scan.retention_audit_ok', { sealed: t.live, maxSeq: snap.maxSeq, known: t.rows });
  return { ok: fresh === 0, tally: t };
}
