import { chunk } from '../../platform/db.ts';
import { jobGrant } from '../../platform/authority.ts';
import type { JobOf } from '../../jobs/types.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { candidateById } from '../scan/repo-lookup.ts';
import { resolveCandidateReadTemplates } from '../scan/template-read-snapshot.ts';
import { expiredGuestRows, retireGuestRows, setGuestExpiry } from '../quad-codes/repo-guest.ts';
import { guestCodeSlot } from './guest-code.ts';

const BATCH = 500;
/** `inList` takes at most this many values. */
const IN = 20;

/** Expired guest rows are retired (the code stays reserved); lookups already ignore them. */
export async function sweepGuestCodes(ctx: ServiceContext): Promise<void> {
  const now = ctx.clock.now();
  for (;;) {
    const rows = await expiredGuestRows(ctx.env.DB, now, BATCH);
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
        const g = jobGrant(ctx, {
          purpose: 'org_mode.job.kiosk.guest_sweep',
          job: 'kiosk.guest_sweep',
          orgId,
          mode,
          tables: ['pass_quad_codes'],
        });
        retireGuestRows(g, part, now);
        await g.commit();
      }
    if (rows.length < BATCH) return;
  }
}

/** Moves a pass's live guest row to its new window, after a publish changed the window inputs. */
export async function handleGuestWindow(
  job: JobOf<'kiosk.guest_window'>,
  ctx: ServiceContext,
): Promise<void> {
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
  if (!slot) return;
  const g = jobGrant(ctx, {
    purpose: 'org_mode.job.kiosk.guest_window',
    job: 'kiosk.guest_window',
    orgId: job.orgId,
    mode: candidate.pass.mode,
    target: job.passId,
    tables: ['pass_quad_codes'],
  });
  setGuestExpiry(g, job.passId, slot.expiresAt);
  await g.commit();
}
