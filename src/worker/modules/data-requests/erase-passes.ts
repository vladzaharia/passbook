import type { ServiceContext } from '../../platform/service-context.ts';
import { deleteOne, voidOne } from '../org-lifecycle/purge-pass.ts';
import { softDeletePass } from '../passes/repo-pass-trusted.ts';
import { isPassHeld } from '../retention/holds.ts';
import { providerRetirementPending } from '../wallet-providers/repo-sync-retention.ts';
import { markPass } from './erase-grants.ts';
import type { RequestRow } from './repo.ts';
import { type ErasePassRow, loadPass, signatureKeys } from './repo-erase.ts';

const HOUR = 3_600_000;
/** How long a provider may take to retire a pass before the job says so. */
export const PROVIDER_WARN_MS = 72 * HOUR;

export type Outcome = 'done' | 'held' | 'waiting';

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

/** What one run knows of the request's counts; each delete moves it on, a lost race undercounts files. */
export interface Tally {
  raw: string | null;
}

/**
 * Takes one snapshot pass as far as it goes: void and soft-delete, wait for providers, delete. Each step
 * is marked on the snapshot row, so a rerun resumes where this stopped. A pass already gone counts as erased.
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
    await markPass(ctx, orgId, id, row.pass_ref, row.phase, 'deleted', { purgedAt: now });
    return 'done';
  }
  let phase = row.phase;
  if (phase === 'pending') {
    if (await isPassHeld(ctx, orgId, pass.id)) return 'held';
    if (!(pass.removedAt !== null && pass.status === 'voided')) await voidOne(ctx, pass);
    const fresh = (await loadPass(ctx.env.DB, orgId, pass.id)) ?? pass;
    if (fresh.deletedAt === null && !(await softDeletePass(ctx.env.DB, fresh, now, true)))
      return 'held';
    await markPass(ctx, orgId, id, row.pass_ref, 'pending', 'voided');
    phase = 'voided';
  }
  if (phase === 'voided') {
    if (await providerRetirementPending(ctx.env.DB, pass.id)) {
      const since = (await loadPass(ctx.env.DB, orgId, pass.id))?.deletedAt ?? now;
      if (now - since > PROVIDER_WARN_MS)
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
  const files = await deleteOne(ctx, current, keyset, await signatureKeys(ctx.env.DB, pass.id));
  if (files === null) {
    if (!(await isPassHeld(ctx, orgId, pass.id))) return 'waiting';
    await markPass(ctx, orgId, id, row.pass_ref, 'retired', 'pending');
    return 'held';
  }
  const counts = parseCounts(tally.raw);
  const next = JSON.stringify({ ...counts, objects: counts.objects + files });
  await markPass(ctx, orgId, id, row.pass_ref, 'retired', 'deleted', {
    purgedAt: now,
    counts: { from: tally.raw, to: next },
  });
  tally.raw = next;
  return 'done';
}
