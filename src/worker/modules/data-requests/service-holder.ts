import type { z } from 'zod';
import {
  type CreateDataRequestSchema,
  DATA_REQUEST_DUE_DAYS,
  type MyDataRequestSchema,
} from '../../../shared/contracts/data-requests.ts';
import { DEFAULT_TIME_ZONE } from '../../../shared/time-zone.ts';
import { ERASE_GRACE_MS } from '../../platform/authority-requester.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { ConflictError, NotFoundError } from '../../platform/errors.ts';
import { enforceRateLimit } from '../../platform/rate-limit.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { recordAudit } from '../audit/service.ts';
import { getOrgSettings } from '../settings/service.ts';
import { EXPORT_TTL_MS } from './export.ts';
import { findOpen, graceEnd, matchPasses, overlapsOpen } from './repo.ts';
import {
  getMine,
  insertHolderRequest,
  listMine,
  listMyOrgs,
  type MineRow,
  withdrawHolderRequest,
} from './repo-holder.ts';
import { lostRace } from './repo-overlap.ts';
import { passRefs, subjectKeyOf } from './service.ts';

type My = z.infer<typeof MyDataRequestSchema>;

const DAY = 86_400_000;
/** An auto-approved erasure waits this long before the job may start; the holder can withdraw meanwhile. */
const duplicate = () =>
  new ConflictError('You already have this request open.', 'DATA_REQUEST_DUPLICATE');

/** The export is served only inside its week, whether or not the cleanup sweep has run yet. */
const exportLive = (r: MineRow, now: number) =>
  r.state === 'done' &&
  r.export_key !== null &&
  r.closed_at !== null &&
  r.closed_at + EXPORT_TTL_MS > now;

const toMine = (r: MineRow, now: number, timeZone: string): My => ({
  id: r.id,
  orgId: r.org_id,
  orgName: r.org_name,
  kind: r.kind,
  state: r.state,
  createdAt: r.created_at,
  dueAt: r.due_at,
  closedAt: r.closed_at,
  exportReady: exportLive(r, now),
  startsAt: graceEnd(r, now),
  timeZone,
});

/** Every org the holder has a pass in, voided ones included: the orgs they can file with. */
export async function myDataRequestOrgs(ctx: ServiceContext, userId: string) {
  return { items: await listMyOrgs(ctx.env.DB, userId) };
}

async function zoneOf(ctx: ServiceContext, orgId: string): Promise<string> {
  return String((await getOrgSettings(ctx, orgId))['org.timeZone'] ?? DEFAULT_TIME_ZONE);
}

export async function myDataRequests(ctx: ServiceContext, userId: string) {
  const now = ctx.clock.now();
  const rows = await listMine(ctx.env.DB, userId);
  const zones = new Map<string, string>();
  for (const orgId of new Set(rows.map((r) => r.org_id)))
    zones.set(orgId, await zoneOf(ctx, orgId));
  return { items: rows.map((r) => toMine(r, now, zones.get(r.org_id) as string)) };
}

const audit = (
  ctx: ServiceContext,
  userId: string,
  orgId: string,
  id: string,
  action: string,
  detail: Record<string, unknown>,
) =>
  recordAudit(ctx, {
    orgId,
    actorType: 'user',
    actorId: userId,
    action: `data_request.${action}`,
    targetType: 'data_request',
    targetId: id,
    detail,
  });

/**
 * An erasure the holder files for themself goes to `erasing` unless the org turned `privacy.erasureAutoApprove`
 * off, but the job waits out a short grace so a stolen sign-in link cannot erase at once.
 */
export async function createMyDataRequest(
  ctx: ServiceContext,
  userId: string,
  sessionIdHash: string,
  body: z.infer<typeof CreateDataRequestSchema>,
): Promise<My> {
  await enforceRateLimit(ctx.env, 'RL_LOGIN', `data-request:user:${userId}`);
  const ids = await matchPasses(ctx.env.DB, body.orgId, { userId });
  if (ids.length === 0)
    throw new NotFoundError('You have no passes here.', 'DATA_REQUEST_NO_PASSES');
  const subjectKey = await subjectKeyOf(ctx.env, `${body.orgId}|user:${userId}`);
  const refs = await passRefs(ctx.env, body.orgId, ids);
  if (
    (await findOpen(ctx.env.DB, body.orgId, subjectKey, body.kind)) ||
    (await overlapsOpen(
      ctx.env.DB,
      body.orgId,
      body.kind,
      refs.map((r) => r.ref),
    ))
  )
    throw duplicate();
  const now = ctx.clock.now();
  const id = ctx.ids.id();
  const erasure =
    body.kind === 'erasure' &&
    (await getOrgSettings(ctx, body.orgId))['privacy.erasureAutoApprove'] !== false;
  try {
    await insertHolderRequest(
      ctx,
      sessionIdHash,
      {
        id,
        orgId: body.orgId,
        userId,
        kind: body.kind,
        state: erasure ? 'erasing' : 'open',
        note: body.note ?? null,
        now,
        dueAt: now + DATA_REQUEST_DUE_DAYS * DAY,
        subjectKey,
        graceUntil: erasure ? now + ERASE_GRACE_MS : null,
      },
      refs,
    );
  } catch (e) {
    if (classifyD1Error(e)?.kind === 'unique') throw duplicate();
    throw e;
  }
  if (await lostRace(ctx.env.DB, id)) {
    await withdrawHolderRequest(ctx, { userId, sessionIdHash, orgId: body.orgId }, id, now);
    await audit(ctx, userId, body.orgId, id, 'withdraw', { kind: body.kind, reason: 'duplicate' });
    throw duplicate();
  }
  await audit(ctx, userId, body.orgId, id, 'create', {
    kind: body.kind,
    passes: ids.length,
    by: 'holder',
  });
  if (erasure) {
    await audit(ctx, userId, body.orgId, id, 'approve', { kind: 'erasure', passes: ids.length });
  }
  return toMine(
    (await getMine(ctx.env.DB, userId, id)) as MineRow,
    ctx.clock.now(),
    await zoneOf(ctx, body.orgId),
  );
}

export async function withdrawMyDataRequest(
  ctx: ServiceContext,
  userId: string,
  sessionIdHash: string,
  id: string,
): Promise<My> {
  const row = await getMine(ctx.env.DB, userId, id);
  if (!row) throw new NotFoundError('Request not found.', 'DATA_REQUEST_NOT_FOUND');
  if (
    !(await withdrawHolderRequest(
      ctx,
      { userId, sessionIdHash, orgId: row.org_id },
      id,
      ctx.clock.now(),
    ))
  )
    throw new ConflictError('This request can no longer be withdrawn.', 'DATA_REQUEST_STATE');
  await audit(ctx, userId, row.org_id, id, 'withdraw', { kind: row.kind });
  return toMine(
    (await getMine(ctx.env.DB, userId, id)) as MineRow,
    ctx.clock.now(),
    await zoneOf(ctx, row.org_id),
  );
}

/** The holder's own finished export: another person's, an open or expired one is not found. */
export async function myExport(ctx: ServiceContext, userId: string, id: string): Promise<Response> {
  await enforceRateLimit(ctx.env, 'RL_LOGIN', `data-request-export:user:${userId}`);
  const row = await getMine(ctx.env.DB, userId, id);
  const object =
    row?.kind === 'export' && exportLive(row, ctx.clock.now()) && row.export_key
      ? await ctx.env.BUCKET.get(row.export_key)
      : null;
  if (!row || !object) throw new NotFoundError('Request not found.', 'DATA_REQUEST_NOT_FOUND');
  await audit(ctx, userId, row.org_id, id, 'download', {});
  return new Response(object.body, {
    headers: {
      'content-type': 'application/json',
      'content-disposition': `attachment; filename="data-request-${id}.json"`,
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}
