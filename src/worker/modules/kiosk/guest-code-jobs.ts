import type { JobOf } from '../../jobs/types.ts';
import { jobGrant } from '../../platform/authority.ts';
import { chunk } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import {
  expiredGuestRows,
  liveGuestRow,
  retireGuestRows,
  setGuestExpiry,
} from '../quad-codes/repo-guest.ts';
import { candidateById } from '../scan/repo-lookup.ts';
import { resolveCandidateReadTemplates } from '../scan/template-read-snapshot.ts';
import { guestCodeSlot } from './guest-code.ts';

const BATCH = 500;
/** `inList` takes at most this many values. */
const IN = 20;
/** Commits per run, so a backlog cannot pass D1's per-invocation query limit; the rest waits for the next run. */
export const SWEEP_MAX_COMMITS = 100;
const QUERY_ALLOWANCE = 300;

/** Expired guest rows are retired (the code stays reserved); lookups already ignore them. */
export async function sweepGuestCodes(ctx: ServiceContext): Promise<void> {
  const now = ctx.clock.now();
  const startQueries = ctx.queries?.() ?? 0;
  let commits = 0;
  let after = '';
  for (;;) {
    const rows = await expiredGuestRows(ctx.env.DB, now, BATCH, after);
    const groups = new Map<
      string,
      { orgId: string; mode: (typeof rows)[number]['mode']; ids: string[] }
    >();
    for (const r of rows) {
      const key = `${r.orgId}:${r.mode}`;
      const group = groups.get(key) ?? { orgId: r.orgId, mode: r.mode, ids: [] };
      group.ids.push(r.id);
      groups.set(key, group);
    }
    for (const { orgId, mode, ids } of groups.values())
      for (const part of chunk(ids, IN)) {
        if (
          commits >= SWEEP_MAX_COMMITS ||
          (ctx.queries?.() ?? 0) >= startQueries + QUERY_ALLOWANCE
        ) {
          ctx.log.info('kiosk.guest_sweep.deferred', { commits });
          return;
        }
        commits += 1;
        try {
          const g = jobGrant(ctx, {
            purpose: 'org_mode.job.kiosk.guest_sweep',
            job: 'kiosk.guest_sweep',
            orgId,
            mode,
            inactiveOk: true,
            tables: ['pass_quad_codes'],
          });
          retireGuestRows(g, part, now);
          await g.commit();
        } catch (error) {
          ctx.log.error('kiosk.guest_sweep.group_failed', {
            orgId,
            code: 'KIOSK_GUEST_SWEEP_GROUP',
            error,
          });
        }
      }
    const last = rows.at(-1);
    if (!last || rows.length < BATCH) return;
    after = last.id;
  }
}

/** Moves a pass's live guest row to its new window, after a publish changed the window inputs. */
export async function handleGuestWindow(
  job: JobOf<'kiosk.guest_window'>,
  ctx: ServiceContext,
): Promise<void> {
  // Read first: the write holds only while the row still has this end, so a job that ran later wins.
  const stored = await liveGuestRow(ctx.env.DB, job.orgId, job.passId);
  if (!stored) return;
  const candidate = await candidateById(ctx.env.DB, job.orgId, job.passId);
  const manifest = candidate
    ? resolveCandidateReadTemplates(candidate)?.active.manifest
    : undefined;
  if (!candidate || !manifest) return;
  const slot = await guestCodeSlot(ctx, {
    orgId: job.orgId,
    manifest,
    input: candidate.pass.personalization,
    createdAt: candidate.pass.createdAt,
  });
  if (!slot || slot.expiresAt === stored.expiresAt) return;
  const g = jobGrant(ctx, {
    purpose: 'org_mode.job.kiosk.guest_window',
    job: 'kiosk.guest_window',
    orgId: job.orgId,
    mode: candidate.pass.mode,
    target: job.passId,
    tables: ['pass_quad_codes'],
  });
  setGuestExpiry(g, job.passId, slot.expiresAt, stored.expiresAt);
  await g.commit();
}
