import type { Actor } from '../../platform/actor.ts';
import { grant, jobGrant } from '../../platform/authority.ts';
import { CATALOG_PUBLISH_JOB_PURPOSE } from '../../platform/authority-restricted/billing-catalog.ts';
import { all, first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import type { AuditEntry } from '../audit/types.ts';
import { draftIs, HOLD_CODES } from './repo-catalog-guards.ts';
import { insertRun, type RunStart } from './repo-catalog-publish.ts';

export interface HoldRow {
  id: string;
  version: number;
  move_prices: 'none' | 'next_period';
  notice_days: number;
  raises: string;
  scheduled_for: number;
  created_by: string;
  created_at: number;
  cancelled_at: number | null;
  cancelled_by: string | null;
  started_at: number | null;
  doc_json: string;
}

export interface HoldStart {
  id: string;
  version: number;
  movePrices: 'none' | 'next_period';
  noticeDays: number;
  raises: string;
  scheduledFor: number;
  by: string;
  now: number;
  /** The draft's doc_json the impact was computed from. */
  docJson: string;
}

export const openHoldOf = (db: D1Database, version: number) =>
  first<HoldRow>(
    db,
    `SELECT * FROM catalog_publish_holds WHERE version = ? AND cancelled_at IS NULL AND started_at IS NULL`,
    [version],
  );

export const latestHold = (db: D1Database, version: number) =>
  first<HoldRow>(
    db,
    'SELECT * FROM catalog_publish_holds WHERE version = ? ORDER BY created_at DESC, id DESC LIMIT 1',
    [version],
  );

export const dueHolds = (db: D1Database, now: number) =>
  all<HoldRow>(
    db,
    `SELECT * FROM catalog_publish_holds
     WHERE cancelled_at IS NULL AND started_at IS NULL AND scheduled_for <= ? ORDER BY scheduled_for, id`,
    [now],
  );

/** `platform.catalog.publish`: the hold and its audit row land in one batch. */
export async function writeHold(
  ctx: ServiceContext,
  actor: Actor,
  h: HoldStart,
  audit: AuditEntry,
): Promise<void> {
  const g = grant(ctx, {
    purpose: 'platform.catalog.publish',
    principal: actor.principal,
    checks: [...actor.checks, draftIs(h.version, h.docJson)],
    codes: HOLD_CODES,
    tables: ['catalog_publish_holds'],
  });
  g.insertSelect(
    'catalog_publish_holds',
    [
      'id',
      'version',
      'move_prices',
      'notice_days',
      'raises',
      'scheduled_for',
      'created_by',
      'created_at',
      'doc_json',
    ],
    [h.id, h.version, h.movePrices, h.noticeDays, h.raises, h.scheduledFor, h.by, h.now, h.docJson],
  );
  grantedAudit(g, ctx, audit);
  await g.commit();
}

/** Any platform admin cancels an open hold: the version stays a draft and nothing moves. */
export async function writeCancel(
  ctx: ServiceContext,
  actor: Actor,
  holdId: string,
  by: string,
  audit: AuditEntry,
): Promise<void> {
  const g = grant(ctx, {
    purpose: 'platform.catalog.publish',
    principal: actor.principal,
    checks: actor.checks,
    tables: ['catalog_publish_holds'],
  });
  g.update('catalog_publish_holds', {
    set: { cancelled_at: ctx.clock.now(), cancelled_by: by },
    where: { id: holdId, cancelled_at: null, started_at: null },
    require: 'one',
  });
  grantedAudit(g, ctx, audit);
  await g.commit();
}

/** The cron's write for a due hold: claims it, publishes the draft and starts the run, in one batch. */
export async function writeHoldStart(
  ctx: ServiceContext,
  hold: HoldRow,
  run: RunStart,
  audit: AuditEntry,
): Promise<void> {
  const g = jobGrant(ctx, {
    purpose: CATALOG_PUBLISH_JOB_PURPOSE,
    job: 'catalog-hold-due',
    tables: ['catalog_publish_holds', 'catalog_versions', 'catalog_publish_runs'],
  });
  g.update('catalog_publish_holds', {
    set: { started_at: run.now },
    where: { id: hold.id, cancelled_at: null, started_at: null },
    require: 'one',
  });
  g.update('catalog_versions', {
    set: { status: 'published', published_at: run.now },
    where: {
      version: run.version,
      status: 'draft',
      ...(hold.doc_json ? { doc_json: hold.doc_json } : {}),
    },
    require: 'one',
  });
  insertRun(g, run);
  grantedAudit(g, ctx, audit);
  await g.commit();
}

/** The cron cancels a hold whose raises grew while it waited: nothing publishes, the draft stays editable. */
export async function writeHoldCancelByJob(
  ctx: ServiceContext,
  hold: HoldRow,
  audit: AuditEntry,
): Promise<void> {
  const g = jobGrant(ctx, {
    purpose: CATALOG_PUBLISH_JOB_PURPOSE,
    job: 'catalog-hold-due',
    tables: ['catalog_publish_holds'],
  });
  g.update('catalog_publish_holds', {
    set: { cancelled_at: ctx.clock.now() },
    where: { id: hold.id, cancelled_at: null, started_at: null },
    require: 'one',
  });
  grantedAudit(g, ctx, audit);
  await g.commit();
}
