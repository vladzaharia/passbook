import { grantedBatch } from '../../platform/authority.ts';
import { type Check, rowIs } from '../../platform/authority-checks.ts';
import { tenantSql } from '../../platform/authority-cond.ts';
import { writePart } from '../../platform/authority-include.ts';
import { first, type SqlValue } from '../../platform/db.ts';
import { withinLimit } from '../../platform/entitlements.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { RACE_TEMPLATE_INSERT, RACE_TEMPLATE_VERSION_INSERT } from '../scan/race-tags.ts';
import type { CommitArgs } from './persist.ts';
import { writeLineage } from './repo-forks.ts';
import {
  blueprintSource,
  cloneSource,
  importMatches,
  sharedCloneSource,
} from './repo-grant-checks.ts';
import { templateGrant, templateGrants } from './repo-grants.ts';

const CODES = {
  lineage: 'TEMPLATE_VERSION_CONFLICT',
  stale: 'TEMPLATE_VERSION_CONFLICT',
  config: 'TEMPLATE_VERSION_CONFLICT',
};

export async function versionIsRetired(
  db: D1Database,
  templateId: string,
  version: string,
): Promise<boolean> {
  const row = await first<{ found: number }>(
    db,
    'SELECT 1 AS found FROM template_version_tombstones WHERE template_id = ? AND version = ?',
    [templateId, version],
  );
  return !!row;
}

/** The version edits start from (`templates.head_version`). */
export async function headVersionOf(db: D1Database, templateId: string): Promise<string | null> {
  const row = await first<{ head_version: string | null }>(
    db,
    'SELECT head_version FROM templates WHERE id = ?',
    [templateId],
  );
  return row?.head_version ?? null;
}

async function versionExists(db: D1Database, templateId: string, version: string) {
  return !!(await first(
    db,
    'SELECT 1 FROM template_versions WHERE template_id = ? AND version = ?',
    [templateId, version],
  ));
}

/** The stored version row, read back to verify immutable content. */
export interface CommittedVersion {
  version: string | null;
  build_key: string | null;
  manifest: string;
  pass_json: string;
  assets: string;
  report: string;
}

/**
 * Writes the version (and, for a new template, the template) in one grant batch: the author's
 * capability, an unrevoked membership, an active org, and the template as read. A clone also holds a
 * reader grant on its source; an import also needs its queued record unchanged.
 */
export async function writeVersion(
  ctx: ServiceContext,
  args: CommitArgs,
  key: string,
  now: number,
): Promise<{ created: boolean; headMoved: boolean; stored: CommittedVersion | undefined }> {
  const { plan, body } = args;
  const [authority, ...others] = args.authorities;
  if (!authority) throw new ForbiddenError();
  const deferred = args.deferred === true;
  const checks: Check[] = [];
  // A new org template takes a slot of the `templates` limit; platform-owned (shared) templates have none.
  if (plan.isNew && authority.kind !== 'platform')
    checks.push(
      withinLimit(
        'templates',
        "SELECT COUNT(*) FROM templates t WHERE t.org_id = {org} AND t.status <> 'deleted'",
      ),
    );
  if (!plan.isNew)
    checks.push(
      rowIs(
        'templates',
        plan.templateId,
        {
          ...(authority.kind === 'platform' ? { org_id: null } : {}),
          ...(args.guardActive ? { status: 'active' } : {}),
        },
        'lineage',
      ),
    );
  if (args.importSource)
    checks.push(
      importMatches({
        uploadId: args.importSource.uploadId,
        objectKey: args.importSource.objectKey,
        createdBy: args.importSource.createdBy,
        templateId: plan.templateId,
        version: body.version,
      }),
    );
  const source = args.source;
  if (source && source.orgId === null) checks.push(sharedCloneSource(source.id, source.version));
  const fromBlueprint = plan.isNew ? args.sourceBlueprint : undefined;
  if (fromBlueprint) checks.push(blueprintSource(fromBlueprint));
  const { writer, all } = templateGrants(
    ctx,
    [authority, ...others],
    plan.isNew ? 'create' : 'version',
    {
      target: plan.templateId,
      codes: CODES,
      checks,
      deferred,
      ...(args.also ? { alsoTables: args.also.tables } : {}),
    },
  );
  if (source && source.orgId !== null) {
    if (source.authority?.kind !== 'session' || source.authority.orgId !== source.orgId)
      throw new ForbiddenError();
    // The reader grant proves the source is still in the reader's org and the reader still holds access.
    all.unshift(
      templateGrant(ctx, source.authority, 'clone_source', {
        codes: CODES,
        checks: [cloneSource(source.id, source.version)],
      }),
    );
  }

  if (plan.isNew)
    writer.insertSelect(
      'templates',
      [
        ...(authority.kind === 'platform' ? ['org_id'] : []),
        ...(fromBlueprint ? ['source_blueprint'] : []),
        'id',
        'slug',
        'name',
        'description',
        'origin',
        'active_version',
        'head_version',
        'status',
        'styles',
        'created_by',
        'created_at',
        'updated_at',
      ],
      [
        ...(authority.kind === 'platform' ? [null] : []),
        ...(fromBlueprint ? [fromBlueprint] : []),
        plan.templateId,
        args.slug,
        args.name,
        args.description,
        'uploaded',
        null,
        body.version,
        'active',
        JSON.stringify(body.styles),
        args.createdBy,
        now,
        now,
      ],
      { returning: ['id'], tag: RACE_TEMPLATE_INSERT },
    );
  const insertIndex = plan.isNew ? 1 : 0;
  const content: SqlValue[] = [
    JSON.stringify(body.manifest),
    JSON.stringify(body.passJson),
    JSON.stringify(body.assets),
    JSON.stringify(body.report),
  ];
  writer.include(
    writePart(
      `INSERT INTO template_versions
         (template_id, version, build_key, manifest, pass_json, assets, report, created_by, created_at)
       SELECT t.id, ?, ?, ?, ?, ?, ?, ?, ? FROM templates t
       WHERE t.id = ?${authority.kind === 'platform' ? '' : ' AND t.org_id = {org}'}
         AND NOT EXISTS (SELECT 1 FROM template_versions WHERE template_id = ? AND version = ?)
         AND NOT EXISTS (SELECT 1 FROM template_version_tombstones WHERE template_id = ? AND version = ?)
         ${args.freshAfter ? 'AND EXISTS (SELECT 1 FROM templates WHERE id = ? AND head_version = ?)' : ''}
         AND {grant}
       RETURNING version`,
      [
        body.version,
        key,
        ...content,
        args.createdBy,
        now,
        plan.templateId,
        plan.templateId,
        body.version,
        plan.templateId,
        body.version,
        ...(args.freshAfter ? [plan.templateId, args.freshAfter] : []),
      ],
      RACE_TEMPLATE_VERSION_INSERT,
    ),
  );
  // The head moves with every save, a deduplicated one too, but only onto stored content equal to the
  // incoming one: a commit refused for different content leaves it. An ops edit moves it only from its base.
  const headIndex = insertIndex + 1;
  if (!plan.isNew)
    writer.update('templates', {
      set: { head_version: body.version },
      where: { id: plan.templateId, ...(args.freshAfter ? { head_version: args.freshAfter } : {}) },
      when: [
        tenantSql(
          `EXISTS (SELECT 1 FROM template_versions v WHERE v.template_id = {row}.id AND v.version = ?
             AND v.manifest = ? AND v.pass_json = ? AND v.assets = ? AND v.report = ?)`,
          [body.version, ...content],
        ),
      ],
      returning: ['id'],
    });
  // An edit's base belongs to the version it created; a version that already existed keeps its own.
  const lineage =
    args.lineage &&
    (args.lineage.create || !(await versionExists(ctx.env.DB, plan.templateId, body.version)))
      ? args.lineage
      : undefined;
  if (lineage)
    writeLineage(writer, { templateId: plan.templateId, version: body.version, lineage, now });
  for (const part of args.also?.parts ?? []) writer.include(part);
  const results = (await grantedBatch(ctx.env.DB, all)).at(-1) ?? [];
  const stored = await first<CommittedVersion>(
    ctx.env.DB,
    `SELECT version, build_key, manifest, pass_json, assets, report
     FROM template_versions WHERE template_id = ? AND version = ?`,
    [plan.templateId, body.version],
  );
  return {
    created: (results[insertIndex]?.results.length ?? 0) > 0,
    headMoved: plan.isNew || (results[headIndex]?.results.length ?? 0) > 0,
    stored: stored ?? undefined,
  };
}
