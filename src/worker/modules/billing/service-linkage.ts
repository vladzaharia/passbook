import type { z } from 'zod';
import type {
  LinkageCombineSchema,
  LinkageFindingDto,
} from '../../../shared/contracts/billing-linkage.ts';
import type { PlatformCaller } from '../../platform/actor.ts';
import { callerActor } from '../../platform/actor.ts';
import { ConflictError, NotFoundError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import {
  decideFinding,
  type FindingRow,
  findingById,
  listFindings,
  orgsByIds,
} from './repo-linkage.ts';

const orgIdsOf = (row: FindingRow): string[] => JSON.parse(row.org_ids) as string[];

async function dto(ctx: ServiceContext, rows: FindingRow[]): Promise<LinkageFindingDto[]> {
  const orgs = new Map(
    (await orgsByIds(ctx.env.DB, [...new Set(rows.flatMap(orgIdsOf))])).map((o) => [o.id, o]),
  );
  return rows.map((r) => ({
    id: r.id,
    signal: r.signal,
    key: r.signal_key,
    status: r.status,
    orgs: orgIdsOf(r).flatMap((id) => orgs.get(id) ?? []),
    payerOrgId: r.payer_org_id,
    firstSeenAt: r.first_seen_at,
    decidedAt: r.decided_at,
  }));
}

const CURSOR = /^(\d{1,16})_([0-9a-f-]{36})$/;

/** A cursor that does not parse starts from the newest finding. */
export async function listLinkage(
  ctx: ServiceContext,
  q: { status?: FindingRow['status'] | undefined; cursor?: string | undefined; limit: number },
): Promise<{ items: LinkageFindingDto[]; nextCursor: string | null }> {
  const m = q.cursor ? CURSOR.exec(q.cursor) : null;
  const after = m ? { at: Number(m[1]), id: m[2] as string } : undefined;
  const rows = await listFindings(ctx.env.DB, { status: q.status, after, limit: q.limit });
  const page = rows.slice(0, q.limit);
  const last = page[page.length - 1];
  return {
    items: await dto(ctx, page),
    nextCursor: rows.length > q.limit && last ? `${last.first_seen_at}_${last.id}` : null,
  };
}

async function decide(
  ctx: ServiceContext,
  admin: PlatformCaller,
  id: string,
  status: 'combined' | 'dismissed',
  payerOrgId: string | null,
): Promise<LinkageFindingDto> {
  const row = await findingById(ctx.env.DB, id);
  if (!row) throw new NotFoundError('Finding not found.', 'LINKAGE_NOT_FOUND');
  if (payerOrgId !== null && !orgIdsOf(row).includes(payerOrgId))
    throw new ValidationError(
      'The payer must be one of the finding’s organizations.',
      [{ path: 'payerOrgId', message: 'Not one of the organizations.' }],
      'LINKAGE_PAYER_NOT_IN_FINDING',
    );
  const actor = callerActor(admin);
  try {
    await decideFinding(
      ctx,
      admin,
      { id, status, payerOrgId, by: actor.id, now: ctx.clock.now() },
      {
        actorType: actor.type,
        actorId: actor.id,
        orgId: null,
        action: status === 'combined' ? 'billing.linkage_combine' : 'billing.linkage_dismiss',
        targetType: 'billing_linkage',
        targetId: id,
        detail: { signal: row.signal, orgIds: orgIdsOf(row), payerOrgId },
      },
    );
  } catch (error) {
    if (error instanceof ConflictError && error.code === 'LINKAGE_ALREADY_DECIDED')
      throw new ConflictError('This finding was already decided.', 'LINKAGE_ALREADY_DECIDED');
    throw error;
  }
  const [out] = await dto(ctx, [(await findingById(ctx.env.DB, id)) as FindingRow]);
  return out as LinkageFindingDto;
}

export const combineFinding = (
  ctx: ServiceContext,
  admin: PlatformCaller,
  id: string,
  input: z.infer<typeof LinkageCombineSchema>,
) => decide(ctx, admin, id, 'combined', input.payerOrgId);

export const dismissFinding = (ctx: ServiceContext, admin: PlatformCaller, id: string) =>
  decide(ctx, admin, id, 'dismissed', null);
