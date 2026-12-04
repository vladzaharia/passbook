import type { Actor } from '../../platform/actor.ts';
import { type Grant, grant, jobGrant } from '../../platform/authority.ts';
import { CATALOG_PUBLISH_JOB_PURPOSE } from '../../platform/authority-restricted/billing-catalog.ts';
import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import type { AuditEntry } from '../audit/types.ts';
import { draftIs, HOLD_CODES } from './repo-catalog-guards.ts';

export interface RunRow {
  id: string;
  version: number;
  kind: 'publish' | 'retire';
  status: 'running' | 'done' | 'failed';
  move_prices: 'none' | 'next_period';
  notice_days: number;
  presets_total: number;
  presets_done: number;
  current_preset: string | null;
  orgs_moved: number;
  notices: number;
  error_code: string | null;
  started_by: string;
  started_at: number;
  updated_at: number;
  finished_at: number | null;
}

export const runById = (db: D1Database, id: string) =>
  first<RunRow>(db, 'SELECT * FROM catalog_publish_runs WHERE id = ?', [id]);

/** The newest run of a version, publish or retire. */
export const latestRun = (db: D1Database, version: number) =>
  first<RunRow>(
    db,
    'SELECT * FROM catalog_publish_runs WHERE version = ? ORDER BY started_at DESC, id DESC LIMIT 1',
    [version],
  );

export const retireRun = (db: D1Database, version: number) =>
  first<RunRow>(
    db,
    "SELECT * FROM catalog_publish_runs WHERE version = ? AND kind = 'retire' LIMIT 1",
    [version],
  );

export interface RunStart {
  id: string;
  version: number;
  kind: 'publish' | 'retire';
  movePrices: 'none' | 'next_period';
  noticeDays: number;
  presetsTotal: number;
  by: string;
  now: number;
}

/** `platform.catalog.publish`: the draft turns published only if it is still `docJson`; its run row and the audit row land in one batch. */
export async function writePublish(
  ctx: ServiceContext,
  actor: Actor,
  r: RunStart,
  audit: AuditEntry,
  docJson: string,
): Promise<void> {
  const g = grant(ctx, {
    purpose: 'platform.catalog.publish',
    principal: actor.principal,
    checks: [...actor.checks, draftIs(r.version, docJson)],
    codes: HOLD_CODES,
    tables: ['catalog_versions', 'catalog_publish_runs'],
  });
  g.update('catalog_versions', {
    set: { status: 'published', published_at: r.now },
    where: { version: r.version, status: 'draft' },
    require: 'one',
  });
  insertRun(g, r);
  grantedAudit(g, ctx, audit);
  await g.commit();
}

/** `platform.catalog.publish`: a retire run, or a resumed one, with its audit row. */
export async function writeRun(
  ctx: ServiceContext,
  actor: Actor,
  r: RunStart,
  audit: AuditEntry,
): Promise<void> {
  const g = grant(ctx, {
    purpose: 'platform.catalog.publish',
    principal: actor.principal,
    checks: actor.checks,
    tables: ['catalog_publish_runs'],
  });
  insertRun(g, r);
  grantedAudit(g, ctx, audit);
  await g.commit();
}

export function insertRun(g: Grant, r: RunStart): void {
  g.insertSelect(
    'catalog_publish_runs',
    [
      'id',
      'version',
      'kind',
      'status',
      'move_prices',
      'notice_days',
      'presets_total',
      'started_by',
      'started_at',
      'updated_at',
    ],
    [
      r.id,
      r.version,
      r.kind,
      'running',
      r.movePrices,
      r.noticeDays,
      r.presetsTotal,
      r.by,
      r.now,
      r.now,
    ],
  );
}

export interface RunProgress {
  status: 'running' | 'done' | 'failed';
  presetsDone: number;
  current: string | null;
  orgsMoved: number;
  notices: number;
  errorCode: string | null;
  now: number;
}

/** The job's own write: its place, counts and end. */
export async function writeProgress(
  ctx: ServiceContext,
  runId: string,
  p: RunProgress,
): Promise<void> {
  const g = jobGrant(ctx, {
    purpose: CATALOG_PUBLISH_JOB_PURPOSE,
    job: 'catalog-publish',
    tables: ['catalog_publish_runs'],
  });
  g.update('catalog_publish_runs', {
    set: {
      status: p.status,
      presets_done: p.presetsDone,
      current_preset: p.current,
      orgs_moved: p.orgsMoved,
      notices: p.notices,
      error_code: p.errorCode,
      updated_at: p.now,
      finished_at: p.status === 'running' ? null : p.now,
    },
    where: { id: runId },
    require: 'one',
  });
  await g.commit();
}

/** Puts a failed run back to running, so a resume does not need a second row. */
export async function writeResume(
  ctx: ServiceContext,
  actor: Actor,
  runId: string,
  now: number,
  audit: AuditEntry,
): Promise<void> {
  const g = grant(ctx, {
    purpose: 'platform.catalog.publish',
    principal: actor.principal,
    checks: actor.checks,
    tables: ['catalog_publish_runs'],
  });
  g.update('catalog_publish_runs', {
    set: { status: 'running', error_code: null, updated_at: now, finished_at: null },
    where: { id: runId, status: 'failed' },
    require: 'one',
  });
  grantedAudit(g, ctx, audit);
  await g.commit();
}
