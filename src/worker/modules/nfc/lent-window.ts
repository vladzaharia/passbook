import { applyDefaults } from '../../../passkit/template/manifest.ts';
import type { Personalization, TemplateManifest } from '../../../passkit/types.ts';
import type { JobOf } from '../../jobs/types.ts';
import { jobGrant } from '../../platform/authority.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { candidateById } from '../scan/repo-lookup.ts';
import { guestEnd } from './guest-end.ts';
import { lentBindings } from './repo-lent-window.ts';

const DAY_MS = 86_400_000;

/** Only a pass on a guest plan can hold a lent tag; read from the manifest the publish already has. */
export function onGuestPlan(manifest: TemplateManifest, personalization: Personalization): boolean {
  const access = manifest.scan?.access;
  if (!access) return false;
  const inputs = applyDefaults(manifest, personalization);
  return access.plans.find((p) => p.id === inputs[access.input.plan])?.kind === 'guest';
}

/** Queues a recompute; the job looks for lent tags, so the publish itself adds no D1 round trip. */
export async function queueLentWindow(
  ctx: ServiceContext,
  pass: { id: string; orgId: string },
): Promise<void> {
  await ctx.env.JOBS.send({ kind: 'tags.lent_window', passId: pass.id, orgId: pass.orgId });
}

/**
 * Moves the expiry of a pass's active lent tags to its new window end, still capped by the type's
 * `binding_days` from the bind. A pass that left its guest plan keeps the expiry it had.
 */
export async function handleLentWindow(
  job: JobOf<'tags.lent_window'>,
  ctx: ServiceContext,
): Promise<void> {
  const rows = await lentBindings(ctx.env.DB, job.passId, job.orgId, ctx.clock.now());
  if (rows.length === 0) return;
  const candidate = await candidateById(ctx.env.DB, job.orgId, job.passId);
  const endsAt = candidate ? await guestEnd(ctx, job.orgId, candidate) : null;
  if (endsAt === null) return;
  for (const row of rows) {
    const byType = row.binding_days ? row.bound_at + row.binding_days * DAY_MS : endsAt;
    // expires_at must follow bound_at: a window shortened to before the bind lapses at once.
    const next = Math.max(Math.min(byType, endsAt), row.bound_at + 1);
    if (next === row.expires_at) continue;
    const g = jobGrant(ctx, {
      purpose: 'org_mode.job.nfc.lent_window',
      job: 'nfc.lent_window',
      orgId: job.orgId,
      mode: row.mode,
      tables: ['tag_bindings'],
    });
    g.joined('tag_bindings', {
      via: 'tag_id',
      where: { id: row.id, ended_at: null },
      set: { expires_at: next },
    });
    await g.commit();
    ctx.log.info('tag.lent_window.moved', { orgId: job.orgId, code: 'TAG_LENT_WINDOW_MOVED' });
  }
}
