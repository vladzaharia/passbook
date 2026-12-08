import type {
  ScreenArt,
  ScreenArtFocus,
  ScreenArtKind,
  ScreenArtList,
} from '../../../shared/contracts/screen-art.ts';
import { POSTER_MESSAGES } from '../../../shared/copy/screen-art.ts';
import { grant } from '../../platform/authority.ts';
import { exists } from '../../platform/authority-cond.ts';
import { requireEntitled } from '../../platform/entitlements.ts';
import { NotFoundError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { capabilityChecks, tenantPrincipal } from '../passes/repo-authority.ts';
import type { ScreenArtActor } from './ports.ts';
import { artById, listArt, markReconcile } from './repo.ts';
import { deleteStatement, updateStatement } from './repo-write.ts';

const PAGE = 54;

const notFound = () =>
  new NotFoundError(POSTER_MESSAGES.SCREEN_ART_NOT_FOUND, 'SCREEN_ART_NOT_FOUND');
const badCursor = () => new ValidationError('Invalid cursor.', [], 'INVALID_CURSOR');

function parseCursor(cursor: string | undefined) {
  if (cursor === undefined) return undefined;
  const at = cursor.indexOf(':');
  const createdAt = Number(cursor.slice(0, at));
  const id = cursor.slice(at + 1);
  if (at < 1 || !Number.isInteger(createdAt) || createdAt < 0 || !id) throw badCursor();
  return { createdAt, id };
}

/** Every row of the org, quarantined ones included (listed with no image). */
export async function listScreenArt(
  ctx: ServiceContext,
  orgId: string,
  query: { kind?: ScreenArtKind; cursor?: string },
): Promise<ScreenArtList> {
  const page = await listArt(ctx.env.DB, orgId, {
    kind: query.kind,
    after: parseCursor(query.cursor),
    limit: PAGE,
  });
  return page;
}

/** The stored row of the org, for the image route and the writes: quarantined rows are not the org's to touch. */
async function activeRow(ctx: ServiceContext, orgId: string, id: string) {
  const row = await artById(ctx.env.DB, orgId, id);
  if (row?.art.status !== 'active') throw notFound();
  return row;
}

export async function screenArtImage(ctx: ServiceContext, orgId: string, id: string) {
  const row = await activeRow(ctx, orgId, id);
  const object = await ctx.env.BUCKET.get(row.r2Key);
  if (!object) throw notFound();
  return { art: row.art, body: object.body };
}

export interface PatchInput {
  orgId: string;
  id: string;
  actor: ScreenArtActor;
  authority: TenantPassWrite;
  name?: string;
  focus?: ScreenArtFocus;
}

/** Rename works after a lapse; moving the focus is part of the entitled feature. */
export async function patchScreenArt(ctx: ServiceContext, input: PatchInput): Promise<ScreenArt> {
  const { orgId, id } = input;
  const row = await activeRow(ctx, orgId, id);
  if (input.focus !== undefined) {
    if (row.art.kind !== 'poster')
      throw new ValidationError(POSTER_MESSAGES.SCREEN_ART_UNKNOWN, [], 'SCREEN_ART_UNKNOWN');
    await requireEntitled(ctx, orgId, 'scanning.display');
  }
  const now = ctx.clock.now();
  const g = grant(ctx, {
    purpose: 'org.screen_art.update',
    principal: tenantPrincipal(input.authority),
    checks: capabilityChecks(input.authority),
    tables: ['org_screen_art'],
  });
  grantedAudit(
    g,
    ctx,
    {
      orgId,
      actorType: input.actor.type,
      actorId: input.actor.id,
      action: 'screen_art.update',
      targetType: 'screen_art',
      targetId: id,
      detail: {
        kind: row.art.kind,
        sha: row.art.sha,
        ...(input.name !== undefined ? { renamed: true } : {}),
        ...(input.focus !== undefined ? { focus: input.focus } : {}),
      },
    },
    [exists('org_screen_art', { id, status: 'active' })],
  );
  const updated = updateStatement(g, id, { name: input.name, focus: input.focus }, now);
  const results = await g.commit();
  if (!(results[g.indexOf(updated)]?.results ?? []).length) throw notFound();
  const stored = await artById(ctx.env.DB, orgId, id);
  if (!stored) throw notFound();
  return stored.art;
}

export interface DeleteInput {
  orgId: string;
  id: string;
  actor: ScreenArtActor;
  authority: TenantPassWrite;
}

/** Never entitled: takedown and erasure do not wait on billing. The object goes after the row; a failed delete is left to the reconcile. */
export async function deleteScreenArt(ctx: ServiceContext, input: DeleteInput): Promise<void> {
  const { orgId, id } = input;
  const row = await activeRow(ctx, orgId, id);
  await markReconcile(ctx.env.DB, orgId, ctx.clock.now());
  const g = grant(ctx, {
    purpose: 'org.screen_art.delete',
    principal: tenantPrincipal(input.authority),
    checks: capabilityChecks(input.authority),
    tables: ['org_screen_art'],
  });
  grantedAudit(
    g,
    ctx,
    {
      orgId,
      actorType: input.actor.type,
      actorId: input.actor.id,
      action: 'screen_art.delete',
      targetType: 'screen_art',
      targetId: id,
      detail: { kind: row.art.kind, sha: row.art.sha },
    },
    [exists('org_screen_art', { id, status: 'active' })],
  );
  const removed = deleteStatement(g, id);
  const results = await g.commit();
  if (!(results[g.indexOf(removed)]?.results ?? []).length) throw notFound();
  try {
    await ctx.env.BUCKET.delete(row.r2Key);
  } catch {
    ctx.log.error('screen_art.object_delete_failed', { code: 'SCREEN_ART_OBJECT_DELETE_FAILED' });
  }
}
