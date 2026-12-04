import type { ServiceContext } from '../../platform/service-context.ts';
import { suppressHolder } from '../holders/repo-suppressions.ts';
import { deleteOne, voidOne } from '../org-lifecycle/purge-pass.ts';
import type { Pass } from '../passes/repo-map.ts';
import { deleteObjects } from '../passes/repo-ops-retention.ts';
import { softDeletePass } from '../passes/repo-pass-trusted.ts';
import { dropPrintPdfs } from '../prints/pdf-drop.ts';
import { isPassHeld } from '../retention/holds.ts';
import { providerRetirementPending } from '../wallet-providers/repo-sync-retention.ts';
import { markPass, markProvidersSlow, releasePass } from './erase-grants.ts';
import type { RequestRow } from './repo.ts';
import {
  type ErasePassRow,
  type ErasePhase,
  eraseRequest,
  loadPass,
  passObjectKeys,
  signatureKeys,
} from './repo-erase.ts';
import { ownerFence } from './service.ts';

const HOUR = 3_600_000;
/** How long a provider may take to retire a pass before the job says so. */
export const PROVIDER_WARN_MS = 72 * HOUR;

export type Outcome = 'done' | 'held' | 'waiting' | 'released';

export interface Counts {
  passes: number;
  objects: number;
  scrubbedRows: number;
}

export const parseCounts = (raw: string | null): Counts => {
  try {
    const v = raw ? (JSON.parse(raw) as Partial<Counts>) : {};
    return { passes: v.passes ?? 0, objects: v.objects ?? 0, scrubbedRows: v.scrubbedRows ?? 0 };
  } catch {
    return { passes: 0, objects: 0, scrubbedRows: 0 };
  }
};

/** What one run knows of the request's counts; each delete moves it on, a lost race reads it again. */
export interface Tally {
  raw: string | null;
}

const moved = async (ctx: ServiceContext, row: ErasePassRow, pass: Pass): Promise<boolean> =>
  row.fence !== null &&
  row.fence !== (await ownerFence(ctx.env, pass.holderEmail, pass.ownerUserId));

/** Adds `files` to the request's running total; when another run moved it, reads it again. */
async function addObjects(
  ctx: ServiceContext,
  req: RequestRow,
  tally: Tally,
  row: ErasePassRow,
  from: ErasePhase,
  files: number,
): Promise<void> {
  const counts = parseCounts(tally.raw);
  const next = JSON.stringify({ ...counts, objects: counts.objects + files });
  const ok = await markPass(ctx, req.org_id, req.id, row.pass_ref, from, 'deleted', {
    purgedAt: ctx.clock.now(),
    counts: { from: tally.raw, to: next },
    keys: null,
  });
  tally.raw = ok ? next : ((await eraseRequest(ctx.env.DB, req.id))?.erased_counts ?? tally.raw);
}

const release = async (
  ctx: ServiceContext,
  req: RequestRow,
  row: ErasePassRow,
  from: ErasePhase,
) => {
  ctx.log.info('data_request.pass_released', {
    orgId: req.org_id,
    requestId: req.id,
    code: 'DATA_REQUEST_MOVED',
  });
  await releasePass(ctx, req.org_id, req.id, row.pass_ref, from);
  return 'released' as const;
};

/**
 * Takes one snapshot pass as far as it goes: void and soft-delete, wait for providers, delete. Each step
 * is marked on the snapshot row, so a rerun resumes where this stopped. A pass already gone counts as erased,
 * after the files staged for it are removed. A pass that changed hands since it was listed is released.
 */
export async function erasePass(
  ctx: ServiceContext,
  req: RequestRow,
  row: ErasePassRow,
  keyset: string,
  tally: Tally,
): Promise<Outcome> {
  const { org_id: orgId, id } = req;
  const now = ctx.clock.now();
  const pass = row.pass_id ? await loadPass(ctx.env.DB, orgId, row.pass_id) : null;
  if (!pass) {
    const staged = row.staged_keys ? (JSON.parse(row.staged_keys) as string[]) : [];
    if (staged.length > 0) await deleteObjects(ctx.env.BUCKET, staged);
    const gone = row.scrub_id ?? row.pass_id;
    if (gone) await dropPrintPdfs(ctx, { orgId, id: gone });
    await addObjects(ctx, req, tally, row, row.phase, staged.length);
    return 'done';
  }
  let phase = row.phase;
  if (phase === 'pending') {
    if (await moved(ctx, row, pass)) return release(ctx, req, row, 'pending');
    if (await isPassHeld(ctx, orgId, pass.id)) return 'held';
    await suppressHolder(ctx, orgId, pass.holderEmail, id);
    if (!(pass.removedAt !== null && pass.status === 'voided')) await voidOne(ctx, pass);
    const fresh = (await loadPass(ctx.env.DB, orgId, pass.id)) ?? pass;
    if (fresh.deletedAt === null && !(await softDeletePass(ctx.env.DB, fresh, now, true))) {
      if (await isPassHeld(ctx, orgId, pass.id)) return 'held';
      ctx.log.warn('data_request.pass_refused', {
        orgId,
        requestId: id,
        code: fresh.testDataQuarantined ? 'DATA_REQUEST_QUARANTINED' : 'DATA_REQUEST_CHANGED',
      });
      return 'waiting';
    }
    await markPass(ctx, orgId, id, row.pass_ref, 'pending', 'voided');
    phase = 'voided';
  }
  if (phase === 'voided') {
    if (await providerRetirementPending(ctx.env.DB, pass.id)) {
      const since = (await loadPass(ctx.env.DB, orgId, pass.id))?.deletedAt ?? now;
      if (now - since > PROVIDER_WARN_MS && (await markProvidersSlow(ctx, orgId, id)))
        ctx.log.warn('data_request.provider_slow', {
          orgId,
          requestId: id,
          code: 'DATA_REQUEST_PROVIDER',
        });
      return 'waiting';
    }
    await markPass(ctx, orgId, id, row.pass_ref, 'voided', 'retired');
    phase = 'retired';
  }
  const current = (await loadPass(ctx.env.DB, orgId, pass.id)) ?? pass;
  // Already voided and soft-deleted: a change of hands now no longer stops the erasure, it is logged.
  if (await moved(ctx, row, current))
    ctx.log.info('data_request.pass_moved', {
      orgId,
      requestId: id,
      code: 'DATA_REQUEST_MOVED',
    });
  // The files are named before the rows go: a run that stops between the two finds them here.
  const staged = [
    ...new Set([
      ...(await passObjectKeys(ctx.env.DB, current)),
      ...(await signatureKeys(ctx.env.DB, orgId, pass.id)),
    ]),
  ];
  await markPass(ctx, orgId, id, row.pass_ref, 'retired', 'retired', {
    keys: JSON.stringify(staged),
  });
  const files = await deleteOne(ctx, current, keyset, staged);
  if (files === null) {
    if (!(await isPassHeld(ctx, orgId, pass.id))) return 'waiting';
    await markPass(ctx, orgId, id, row.pass_ref, 'retired', 'pending');
    return 'held';
  }
  await addObjects(ctx, req, tally, row, 'retired', files);
  return 'done';
}
