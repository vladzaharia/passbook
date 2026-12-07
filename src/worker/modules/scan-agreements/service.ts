import type { z } from 'zod';
import type {
  Agreement,
  AgreementCreateSchema,
  AgreementListQuerySchema,
  AgreementPatchSchema,
  AgreementVersion,
  AgreementVersionCreateSchema,
  AgreementVersionPatchSchema,
} from '../../../shared/contracts/scan-agreements.ts';
import { batch, classifyD1Error } from '../../platform/db.ts';
import { ConflictError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { recordAudit } from '../audit/service.ts';
import {
  type AgreementRow,
  agreementById,
  currentVersions,
  insertAgreementStmt,
  insertVersionStmt,
  listAgreementRows,
  type Mode,
  publishVersionStmt,
  touchAgreementStmt,
  updateAgreementStmt,
  updateDraftStmt,
  type VersionRow,
  versionByNumber,
  versionRows,
} from './repo.ts';

export interface Actor {
  type: 'user' | 'api_key';
  id: string;
}

export const noAgreement = () => new NotFoundError('Agreement not found.', 'AGREEMENT_NOT_FOUND');
const archived = () =>
  new ConflictError('This agreement is archived. Restore it first.', 'AGREEMENT_ARCHIVED');

const versionDto = (v: VersionRow): AgreementVersion => ({
  id: v.id,
  version: v.version,
  title: v.title,
  body: v.body,
  publishedAt: v.publishedAt,
  requiresReaccept: v.requiresReaccept,
});

const agreementDto = (row: AgreementRow, current: VersionRow | undefined): Agreement => ({
  id: row.id,
  mode: row.mode,
  kind: row.kind,
  title: row.title,
  minors: row.minors,
  archivedAt: row.archivedAt,
  current: current ? versionDto(current) : null,
});

/** An agreement of this org and mode, else 404: another org's and the other mode's rows do not exist. */
export async function requireAgreement(
  ctx: ServiceContext,
  id: string,
  orgId: string,
  mode: Mode,
): Promise<AgreementRow> {
  const row = await agreementById(ctx.env.DB, id);
  if (!row || row.orgId !== orgId || row.mode !== mode) throw noAgreement();
  return row;
}

export async function readAgreement(ctx: ServiceContext, row: AgreementRow): Promise<Agreement> {
  const current = await currentVersions(ctx.env.DB, [row.id]);
  return agreementDto(row, current.get(row.id));
}

const audit = (
  ctx: ServiceContext,
  actor: Actor,
  orgId: string,
  action: string,
  id: string,
  detail?: Record<string, unknown>,
) =>
  recordAudit(ctx, {
    orgId,
    actorType: actor.type,
    actorId: actor.id,
    action,
    targetType: 'scan_agreement',
    targetId: id,
    ...(detail ? { detail } : {}),
  });

export async function listAgreements(
  ctx: ServiceContext,
  q: { orgId: string; mode: Mode } & z.infer<typeof AgreementListQuerySchema>,
) {
  const rows = await listAgreementRows(ctx.env.DB, q);
  const page = rows.slice(0, q.limit);
  const current = await currentVersions(
    ctx.env.DB,
    page.map((r) => r.id),
  );
  return {
    items: page.map((r) => agreementDto(r, current.get(r.id))),
    nextCursor: rows.length > q.limit ? (page.at(-1)?.id ?? null) : null,
  };
}

export async function createAgreement(
  ctx: ServiceContext,
  actor: Actor,
  orgId: string,
  mode: Mode,
  input: z.infer<typeof AgreementCreateSchema>,
): Promise<Agreement> {
  const row: AgreementRow = {
    id: ctx.ids.id(),
    orgId,
    mode,
    kind: input.kind,
    title: input.title,
    minors: input.minors,
    archivedAt: null,
  };
  await insertAgreementStmt(ctx.env.DB, { ...row, now: ctx.clock.now() }).run();
  await audit(ctx, actor, orgId, 'scan_agreement.create', row.id, { kind: row.kind });
  return agreementDto(row, undefined);
}

export async function updateAgreement(
  ctx: ServiceContext,
  actor: Actor,
  row: AgreementRow,
  input: z.infer<typeof AgreementPatchSchema>,
): Promise<Agreement> {
  const now = ctx.clock.now();
  const edits = input.title !== undefined || input.minors !== undefined;
  if (edits && row.archivedAt !== null && input.archived !== false) throw archived();
  const archive = input.archived === true && row.archivedAt === null;
  const restore = input.archived === false && row.archivedAt !== null;
  const set = {
    ...(input.title === undefined ? {} : { title: input.title }),
    ...(input.minors === undefined ? {} : { minors: input.minors }),
    ...(archive ? { archivedAt: now } : restore ? { archivedAt: null } : {}),
  };
  if (Object.keys(set).length > 0) {
    const done = await updateAgreementStmt(
      ctx.env.DB,
      row.id,
      set,
      now,
      archive ? { orgId: row.orgId, mode: row.mode } : undefined,
    ).run();
    if (archive && done.meta.changes === 0)
      throw new ConflictError(
        'A Lobby still asks guests to accept this agreement. Remove it there first.',
        'AGREEMENT_IN_USE',
      );
    await audit(ctx, actor, row.orgId, 'scan_agreement.update', row.id, {
      ...(archive ? { archived: true } : restore ? { archived: false } : {}),
    });
  }
  return readAgreement(ctx, (await agreementById(ctx.env.DB, row.id)) ?? row);
}

/** Newest first; the cursor is the last version number of the page before. */
export async function listVersions(
  ctx: ServiceContext,
  row: AgreementRow,
  q: { cursor?: string | undefined; limit: number },
) {
  const before = q.cursor === undefined ? undefined : Number.parseInt(q.cursor, 10);
  const rows = await versionRows(ctx.env.DB, row.id, {
    ...(before !== undefined && Number.isFinite(before) ? { before } : {}),
    limit: q.limit + 1,
  });
  const page = rows.slice(0, q.limit);
  return {
    items: page.map(versionDto),
    nextCursor: rows.length > q.limit ? String(page.at(-1)?.version) : null,
  };
}

export async function addVersion(
  ctx: ServiceContext,
  actor: Actor,
  row: AgreementRow,
  input: z.infer<typeof AgreementVersionCreateSchema>,
): Promise<AgreementVersion> {
  if (row.archivedAt !== null) throw archived();
  const id = ctx.ids.id();
  const now = ctx.clock.now();
  try {
    await batch(ctx.env.DB, [
      insertVersionStmt(ctx.env.DB, { id, agreement: row, ...input, now }),
      touchAgreementStmt(ctx.env.DB, row.id, now),
    ]);
  } catch (error) {
    if (classifyD1Error(error)?.kind === 'unique')
      throw new ConflictError(
        'Another version was added at the same time. Try again.',
        'AGREEMENT_VERSION_RACE',
      );
    throw error;
  }
  const added = (await versionRows(ctx.env.DB, row.id)).find((v) => v.id === id);
  if (!added) throw noAgreement();
  await audit(ctx, actor, row.orgId, 'scan_agreement.version_add', row.id, {
    version: added.version,
  });
  return versionDto(added);
}

/** A published version never changes; publishing a draft makes it the current one, and publishing it again is a no-op. */
export async function publishVersion(
  ctx: ServiceContext,
  actor: Actor,
  row: AgreementRow,
  version: number,
): Promise<Agreement> {
  if (row.archivedAt !== null) throw archived();
  const v = await versionByNumber(ctx.env.DB, row.id, version);
  if (!v) throw new NotFoundError('Version not found.', 'AGREEMENT_VERSION_NOT_FOUND');
  if (v.publishedAt !== null) return readAgreement(ctx, row);
  const now = ctx.clock.now();
  const published = await publishVersionStmt(ctx.env.DB, v.id, now).run();
  // A concurrent publish won: the version is published all the same, so this one changes nothing.
  if ((published.meta.changes ?? 0) !== 1) return readAgreement(ctx, row);
  await touchAgreementStmt(ctx.env.DB, row.id, now).run();
  await audit(ctx, actor, row.orgId, 'scan_agreement.publish', row.id, { version });
  return readAgreement(ctx, row);
}

/** Edits a draft in place; a published version is refused here and by the table's trigger. */
export async function editVersion(
  ctx: ServiceContext,
  actor: Actor,
  row: AgreementRow,
  version: number,
  patch: z.infer<typeof AgreementVersionPatchSchema>,
): Promise<AgreementVersion> {
  if (row.archivedAt !== null) throw archived();
  const v = await versionByNumber(ctx.env.DB, row.id, version);
  if (!v) throw new NotFoundError('Version not found.', 'AGREEMENT_VERSION_NOT_FOUND');
  if (v.publishedAt !== null)
    throw new ConflictError(
      'A published version cannot change. Add a new version.',
      'AGREEMENT_VERSION_PUBLISHED',
    );
  const input = {
    title: patch.title ?? v.title,
    body: patch.body ?? v.body,
    requiresReaccept: patch.requiresReaccept ?? v.requiresReaccept,
  };
  const now = ctx.clock.now();
  const [edited] = await batch(ctx.env.DB, [
    updateDraftStmt(ctx.env.DB, v.id, input),
    touchAgreementStmt(ctx.env.DB, row.id, now),
  ]);
  if ((edited?.meta.changes ?? 0) !== 1)
    throw new ConflictError(
      'A published version cannot change. Add a new version.',
      'AGREEMENT_VERSION_PUBLISHED',
    );
  await audit(ctx, actor, row.orgId, 'scan_agreement.version_edit', row.id, { version });
  return versionDto({ ...v, ...input });
}
