import type {
  CatalogPublishStatus,
  PublishCatalog,
  PublishResult,
} from '../../../shared/contracts/catalog-publish.ts';
import type { Actor } from '../../platform/actor.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { ConflictError, NotFoundError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { AuditEntry } from '../audit/types.ts';
import { byUserOf } from '../idp/actor.ts';
import { holdIfRaising, isHeld } from './catalog-hold.ts';
import { getVersionRow, latestPublishedVersion } from './repo-catalog.ts';
import {
  latestRun,
  type RunRow,
  type RunStart,
  retireRun,
  writePublish,
  writeResume,
  writeRun,
} from './repo-catalog-publish.ts';
import { presetIds } from './repo-catalog-publish-reads.ts';
import { validateVersion } from './service-catalog-draft.ts';

const running = () =>
  new ConflictError(
    'A catalog publish is running. Wait for it to finish.',
    'CATALOG_PUBLISH_RUNNING',
  );

export function statusOf(r: RunRow): CatalogPublishStatus {
  return {
    runId: r.id,
    version: r.version,
    kind: r.kind,
    status: r.status,
    movePrices: r.move_prices,
    noticeDays: r.notice_days,
    presetsTotal: r.presets_total,
    presetsDone: r.presets_done,
    current: r.current_preset,
    orgsMoved: r.orgs_moved,
    notices: r.notices,
    errorCode: r.error_code,
    startedAt: r.started_at,
    finishedAt: r.finished_at,
  };
}

const send = (ctx: ServiceContext, runId: string) =>
  ctx.env.JOBS.send({ kind: 'catalog.publish_move', runId });

function auditOf(
  admin: Actor,
  action: string,
  version: number,
  detail: Record<string, unknown>,
): AuditEntry {
  return {
    actorType: admin.actorType,
    actorId: admin.actorId,
    action,
    targetType: 'catalog_version',
    targetId: String(version),
    detail,
  };
}

/**
 * Publishes a draft and starts `catalog.publish_move`; a draft that turns a gate on or up is held 24 h first (`catalog-hold.ts`). Calling it again on a published version whose run failed
 * resumes that run; any other published version is a 409.
 */
export async function publishVersion(
  ctx: ServiceContext,
  admin: Actor,
  version: number,
  input: PublishCatalog,
): Promise<PublishResult> {
  const db = ctx.env.DB;
  const row = await getVersionRow(db, version);
  if (!row) throw new NotFoundError('Catalog version not found.', 'CATALOG_NOT_FOUND');
  if (row.status === 'published') return resume(ctx, admin, version);
  if (await isHeld(db, version))
    throw new ConflictError(
      'This version is on hold. Cancel the hold or wait for it to apply.',
      'CATALOG_PUBLISH_HELD',
    );
  const check = await validateVersion(ctx, version);
  if (!check.valid)
    throw new ValidationError(
      'The draft breaks catalog rules. Fix the errors and publish again.',
      check.violations
        .filter((v) => v.severity === 'error')
        .map((v) => ({ path: 'version', message: v.message })),
      'CATALOG_INVALID',
    );
  const held = await holdIfRaising(ctx, admin, version, input, row.doc_json);
  if (held) return held;
  const start: RunStart = {
    id: ctx.ids.id(),
    version,
    kind: 'publish',
    movePrices: input.movePrices,
    noticeDays: input.noticeDays,
    presetsTotal: (await presetIds(db, version)).length,
    by: await byUserOf(db, admin),
    now: ctx.clock.now(),
  };
  try {
    await writePublish(
      ctx,
      admin,
      start,
      auditOf(admin, 'platform.catalog.publish', version, {
        ...input,
        presets: start.presetsTotal,
      }),
      row.doc_json,
    );
  } catch (e) {
    if (classifyD1Error(e)?.kind === 'unique') throw running();
    throw e;
  }
  await send(ctx, start.id);
  ctx.log.info('catalog.publish_started', { version, runId: start.id });
  return statusOf((await latestRun(db, version)) as RunRow);
}

async function resume(
  ctx: ServiceContext,
  admin: Actor,
  version: number,
): Promise<CatalogPublishStatus> {
  const last = await latestRun(ctx.env.DB, version);
  if (last?.kind !== 'publish' || last.status === 'done')
    throw new ConflictError('This version is already published.', 'CATALOG_NOT_DRAFT');
  if (last.status === 'failed') {
    try {
      await writeResume(
        ctx,
        admin,
        last.id,
        ctx.clock.now(),
        auditOf(admin, 'platform.catalog.publish', version, { resumed: last.id }),
      );
    } catch (e) {
      if (classifyD1Error(e)?.kind === 'unique') throw running();
      throw e;
    }
  }
  await send(ctx, last.id);
  return statusOf((await latestRun(ctx.env.DB, version)) as RunRow);
}

/** Retires a published version that is not the newest. Recorded as a run: the version row cannot change. */
export async function retireVersion(
  ctx: ServiceContext,
  admin: Actor,
  version: number,
): Promise<CatalogPublishStatus> {
  const db = ctx.env.DB;
  const row = await getVersionRow(db, version);
  if (!row) throw new NotFoundError('Catalog version not found.', 'CATALOG_NOT_FOUND');
  if (row.status !== 'published')
    throw new ConflictError('Only a published version can be retired.', 'CATALOG_NOT_PUBLISHED');
  if ((await latestPublishedVersion(db))?.version === version)
    throw new ConflictError('The current version cannot be retired.', 'CATALOG_CURRENT');
  if (await retireRun(db, version))
    throw new ConflictError('This version is already retired.', 'CATALOG_RETIRED');
  const start: RunStart = {
    id: ctx.ids.id(),
    version,
    kind: 'retire',
    movePrices: 'none',
    noticeDays: 0,
    presetsTotal: 0,
    by: await byUserOf(db, admin),
    now: ctx.clock.now(),
  };
  try {
    await writeRun(ctx, admin, start, auditOf(admin, 'platform.catalog.retire', version, {}));
  } catch (e) {
    if (classifyD1Error(e)?.kind === 'unique') throw running();
    throw e;
  }
  await send(ctx, start.id);
  return statusOf((await latestRun(db, version)) as RunRow);
}

export async function publishStatus(
  ctx: ServiceContext,
  version: number,
): Promise<CatalogPublishStatus> {
  const run = await latestRun(ctx.env.DB, version);
  if (!run) throw new NotFoundError('No publish run for this version.', 'CATALOG_RUN_NOT_FOUND');
  return statusOf(run);
}
