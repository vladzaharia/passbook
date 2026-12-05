import { presetOrder } from '../../../shared/contracts/entitlements/presets.ts';
import type { EntitlementKey } from '../../../shared/contracts/entitlements.ts';
import type { EntitlementValues } from '../../../shared/entitlement-impact.ts';
import type { JobOf } from '../../jobs/types.ts';
import { AppError, ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { parseStored, parseValuesJson } from '../orgs/preset-values.ts';
import { FANOUT_MAX, loadPresetValues, setPreset } from '../orgs/presets-service.ts';
import { presetRows } from '../orgs/repo-entitlements.ts';
import { pendingCount, pendingOrgs, type SystemCaller } from '../orgs/repo-presets.ts';
import { noticeEnd, reductions, writeNotices } from './catalog-publish-notices.ts';
import { projectOrg } from './projection.ts';
import { type RunRow, runById, writeProgress } from './repo-catalog-publish.ts';
import { planValueRows, presetIds } from './repo-catalog-publish-reads.ts';
import { valueRanks } from './repo-projection.ts';

/** The version's plans that have a preset, in ladder order: one preset per call walks this list. */
async function workList(db: D1Database, version: number): Promise<string[]> {
  return (await presetIds(db, version)).sort(presetOrder);
}

export async function desiredValues(
  ctx: ServiceContext,
  version: number,
  preset: string,
): Promise<EntitlementValues> {
  const rows = await planValueRows(ctx.env.DB, version, preset);
  const out: EntitlementValues = {};
  for (const r of rows) {
    const value = parseStored(ctx, r.key, r.value);
    if (value !== undefined) (out as Record<string, unknown>)[r.key as EntitlementKey] = value;
  }
  return out;
}

/** True while the version's values differ from the preset and organizations still wait for its last edit. */
async function editWaits(
  ctx: ServiceContext,
  preset: string,
  values: Record<string, never>,
  revision: number,
): Promise<boolean> {
  if ((await pendingCount(ctx.env.DB, preset, revision)) === 0) return false;
  const current = (await loadPresetValues(ctx)).get(preset) ?? {};
  return Object.entries(values).some(
    ([key, value]) =>
      JSON.stringify((current as Record<string, unknown>)[key]) !== JSON.stringify(value),
  );
}

interface Step {
  presetDone: boolean;
  moved: number;
  notices: number;
}

/** One preset, up to 50 orgs: applies the edit, writes notices for the orgs about to move, moves them. */
async function stepPreset(ctx: ServiceContext, run: RunRow, preset: string): Promise<Step> {
  const db = ctx.env.DB;
  const mover: SystemCaller = { system: true, userId: run.started_by };
  const actor = { type: 'system', id: null } as const;
  const values = (await desiredValues(ctx, run.version, preset)) as Record<string, never>;
  const metaOf = async () => {
    const meta = (await presetRows(db)).find((p) => p.preset === preset);
    if (!meta) throw new AppError('PRESET_NOT_FOUND', 404, 'Preset not found.');
    return meta;
  };
  let meta = await metaOf();
  // A preset with no recorded edit refuses a new one while orgs wait: move those first, then the next call applies
  // it. With a recorded edit, waiting orgs still fail the run (`PRESET_MOVING`): that cut is not this version's.
  if (meta.previous_values === null && (await editWaits(ctx, preset, values, meta.revision))) {
    const carried = await setPreset(
      ctx,
      actor,
      mover,
      { preset, expectedRevision: meta.revision, values: {} } as never,
      FANOUT_MAX,
    );
    const left = await pendingCount(db, preset, meta.revision);
    if (carried.moved === 0 && left > 0)
      throw new AppError('PRESET_MOVE_FAILED', 500, 'No organization moved. Resume the publish.');
    return { presetDone: false, moved: carried.moved, notices: 0 };
  }
  // Applies the edit when the preset differs; with limit 0 no org moves yet.
  await setPreset(
    ctx,
    actor,
    mover,
    { preset, expectedRevision: meta.revision, values } as never,
    0,
  );
  meta = await metaOf();
  const waiting = await pendingOrgs(db, preset, meta.revision, FANOUT_MAX);
  if (waiting.length === 0) return { presetDone: true, moved: 0, notices: 0 };

  let notices = 0;
  const noticed: string[] = [];
  if (run.notice_days > 0) {
    const before = parseValuesJson(ctx, meta.previous_values);
    const after = (await loadPresetValues(ctx)).get(preset) ?? {};
    const ranks = await valueRanks(db);
    for (const org of waiting) {
      try {
        const list = reductions(ctx, org.org_id, before, after, ranks);
        if (list.length === 0) continue;
        const end = await noticeEnd(ctx, org.org_id, run.notice_days);
        notices += await writeNotices(ctx, org.org_id, run.version, list, end);
        noticed.push(org.org_id);
      } catch (error) {
        ctx.log.error('catalog.notice_failed', {
          orgId: org.org_id,
          code: 'CATALOG_NOTICE_FAILED',
          error,
        });
      }
    }
  }
  const result = await setPreset(
    ctx,
    actor,
    mover,
    { preset, expectedRevision: meta.revision, values } as never,
    FANOUT_MAX,
  );
  // The notice grants hold the old values: project them onto the moved orgs now.
  for (const orgId of noticed) await projectOrg(ctx, orgId);
  const left = await pendingCount(db, preset, meta.revision);
  if (result.moved === 0 && left > 0)
    throw new AppError('PRESET_MOVE_FAILED', 500, 'No organization moved. Resume the publish.');
  return { presetDone: left === 0, moved: result.moved, notices };
}

/**
 * `catalog.publish_move`: one preset and up to 50 orgs per call, then it queues itself. The run row holds the place
 * (`presets_done`), so a failed run resumes where it stopped. A retire run only closes.
 */
export async function handleCatalogPublishMove(
  job: JobOf<'catalog.publish_move'>,
  ctx: ServiceContext,
): Promise<void> {
  const db = ctx.env.DB;
  const run = await runById(db, job.runId);
  if (run?.status !== 'running') return;
  const base = {
    presetsDone: run.presets_done,
    current: run.current_preset,
    orgsMoved: run.orgs_moved,
    notices: run.notices,
    errorCode: null,
    now: ctx.clock.now(),
  };
  if (run.kind === 'retire') {
    await writeProgress(ctx, run.id, { ...base, status: 'done', current: null });
    return;
  }
  const list = await workList(db, run.version);
  const preset = list[run.presets_done];
  if (preset === undefined) {
    await writeProgress(ctx, run.id, { ...base, status: 'done', current: null });
    return;
  }
  try {
    const step = await stepPreset(ctx, run, preset);
    const done = run.presets_done + (step.presetDone ? 1 : 0);
    const finished = done >= list.length;
    await writeProgress(ctx, run.id, {
      ...base,
      status: finished ? 'done' : 'running',
      presetsDone: done,
      current: finished ? null : step.presetDone ? (list[done] ?? null) : preset,
      orgsMoved: run.orgs_moved + step.moved,
      notices: run.notices + step.notices,
      now: ctx.clock.now(),
    });
    if (!finished) await ctx.env.JOBS.send({ kind: 'catalog.publish_move', runId: run.id });
  } catch (error) {
    const code =
      error instanceof AppError || error instanceof ConflictError ? error.code : 'PUBLISH_FAILED';
    ctx.log.error('catalog.publish_failed', { runId: run.id, preset, code, error });
    await writeProgress(ctx, run.id, {
      ...base,
      status: 'failed',
      current: preset,
      errorCode: code,
    });
  }
}
