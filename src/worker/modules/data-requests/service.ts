import type { z } from 'zod';
import {
  type AdminCreateDataRequestSchema,
  DATA_REQUEST_DUE_DAYS,
  type DataRequest,
  type DataRequestState,
  type DeclineDataRequestSchema,
  type ExtendDataRequestSchema,
} from '../../../shared/contracts/data-requests.ts';
import { normalizeEmail } from '../../../shared/email.ts';
import { keyedDigest } from '../../platform/crypto.ts';
import { chunk, classifyD1Error } from '../../platform/db.ts';
import { ConflictError, ForbiddenError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { receiptFile } from '../retention/console.ts';
import { writeSubjectExport } from './export.ts';
import {
  existingRefs,
  findOpen,
  getRequest,
  graceEnd,
  listRequests,
  matchPasses,
  OPEN_STATES,
  overlapsOpen,
  passCounts,
  passOwners,
  type RequestRow,
  receiptIds,
  snapshotPassIds,
  toDataRequest,
} from './repo.ts';
import {
  approveGrant,
  createGrant,
  declineGrant,
  exportDoneGrant,
  extendGrant,
  type PassRef,
  REF_CHUNK,
  snapshotGrant,
  withdrawGrant,
} from './repo-grants.ts';
import { lostRace, takenRefs } from './repo-overlap.ts';

const DAY = 86_400_000;
const SUBJECT = 'data-request.subject.v1';
const PASS_REF = 'data-request.pass.v1';
const PAGE = 200;

type Create = z.infer<typeof AdminCreateDataRequestSchema>;

const notFound = () => new NotFoundError('Request not found.', 'DATA_REQUEST_NOT_FOUND');
const duplicate = () =>
  new ConflictError('A request for this person is already open.', 'DATA_REQUEST_DUPLICATE');

const FENCE = 'data-request.fence.v1';

/** Names who holds a pass, so a pass that changed hands after it was listed is told apart. */
export const ownerFence = (
  env: object,
  holderEmail: string | null,
  ownerUserId: string | null,
): Promise<string> => keyedDigest(env, FENCE, `${holderEmail ?? ''}|${ownerUserId ?? ''}`);

export async function passRefs(
  env: { DB: D1Database },
  orgId: string,
  ids: string[],
): Promise<PassRef[]> {
  const owners = await passOwners(env.DB, orgId, ids);
  return Promise.all(
    ids.map(async (id) => {
      const o = owners.get(id);
      return {
        id,
        ref: await keyedDigest(env, PASS_REF, id),
        fence: o ? await ownerFence(env, o.holder_email, o.owner_user_id) : null,
      };
    }),
  );
}

/** A keyed digest names the person for dedupe; an email or pass ids never sit in the column. */
export function subjectKeyOf(env: object, subject: string): Promise<string> {
  return keyedDigest(env, SUBJECT, subject);
}

/** Org managers see the person's email; a reader or a read-only key sees the request without it. */
export async function canSeeEmail(check: () => Promise<unknown>): Promise<boolean> {
  try {
    await check();
    return true;
  } catch (e) {
    if (e instanceof ForbiddenError) return false;
    throw e;
  }
}

async function views(
  ctx: ServiceContext,
  orgId: string,
  rows: RequestRow[],
  showEmail: boolean,
): Promise<DataRequest[]> {
  const ids = rows.map((r) => r.id);
  const [counts, receipts] = await Promise.all([
    passCounts(ctx.env.DB, orgId, ids),
    receiptIds(ctx.env.DB, orgId, ids),
  ]);
  const now = ctx.clock.now();
  return rows.map((r) =>
    toDataRequest(r, {
      passCount: counts.get(r.id) ?? 0,
      receiptId: receipts.get(r.id) ?? null,
      showEmail,
      now,
    }),
  );
}

async function viewOne(
  ctx: ServiceContext,
  orgId: string,
  id: string,
  showEmail: boolean,
): Promise<DataRequest> {
  const row = await getRequest(ctx.env.DB, orgId, id);
  if (!row) throw notFound();
  return (await views(ctx, orgId, [row], showEmail))[0] as DataRequest;
}

export async function listDataRequests(
  ctx: ServiceContext,
  orgId: string,
  state: DataRequestState | undefined,
  showEmail: boolean,
) {
  const rows = await listRequests(ctx.env.DB, orgId, state, PAGE);
  return { items: await views(ctx, orgId, rows, showEmail), nextCursor: null };
}

export const getDataRequest = viewOne;

/** Snapshot slices after the first, each in its own batch. Passes already in the snapshot are skipped. */
async function snapshot(
  ctx: ServiceContext,
  a: TenantPassWrite,
  requestId: string,
  refs: PassRef[],
): Promise<void> {
  for (const part of chunk(refs, REF_CHUNK)) await snapshotGrant(ctx, a, requestId, part).commit();
}

export async function createDataRequest(
  ctx: ServiceContext,
  a: TenantPassWrite,
  body: Create,
): Promise<DataRequest> {
  const email = body.contactEmail ? normalizeEmail(body.contactEmail) : null;
  const ids = await matchPasses(ctx.env.DB, a.orgId, {
    email,
    passIds: body.passIds,
    externalIds: body.externalIds,
  });
  if (ids.length === 0)
    throw new NotFoundError('No passes match this person.', 'DATA_REQUEST_NO_PASSES');
  const named = JSON.stringify([...(body.passIds ?? []), ...(body.externalIds ?? [])].sort());
  const subjectKey = await subjectKeyOf(
    ctx.env,
    `${a.orgId}|${email ? `email:${email}` : `ids:${named}`}`,
  );
  const refs = await passRefs(ctx.env, a.orgId, ids);
  if (
    (await findOpen(ctx.env.DB, a.orgId, subjectKey, body.kind)) ||
    (await overlapsOpen(
      ctx.env.DB,
      a.orgId,
      body.kind,
      refs.map((r) => r.ref),
    ))
  )
    throw duplicate();
  const now = ctx.clock.now();
  const id = ctx.ids.id();
  const [head = [], ...rest] = chunk(refs, REF_CHUNK);
  try {
    await createGrant(
      ctx,
      a,
      {
        id,
        kind: body.kind,
        contactEmail: email,
        subjectKey,
        verifiedBy: body.verifiedBy,
        note: body.note ?? null,
        now,
        dueAt: now + DATA_REQUEST_DUE_DAYS * DAY,
      },
      head,
      { kind: body.kind, passes: ids.length, verifiedBy: body.verifiedBy, by: 'admin' },
    ).commit();
  } catch (e) {
    if (classifyD1Error(e)?.kind === 'unique') throw duplicate();
    throw e;
  }
  for (const part of rest) await snapshotGrant(ctx, a, id, part).commit();
  if (await lostRace(ctx.env.DB, id)) {
    await withdrawGrant(ctx, a, id, { kind: body.kind, reason: 'duplicate' }).commit();
    throw duplicate();
  }
  return viewOne(ctx, a.orgId, id, true);
}

function open(row: RequestRow | null): RequestRow {
  if (!row) throw notFound();
  if (row.state !== 'open')
    throw new ConflictError('This request is no longer open.', 'DATA_REQUEST_STATE');
  return row;
}

/**
 * Erasure: the pass snapshot is brought up to date and the request moves to `erasing` (the job picks it up).
 * Export: the subject's file is written and the request is done.
 */
export async function approveDataRequest(
  ctx: ServiceContext,
  a: TenantPassWrite,
  id: string,
  rowVersion: number,
): Promise<DataRequest> {
  const row = open(await getRequest(ctx.env.DB, a.orgId, id));
  if (row.row_version !== rowVersion)
    throw new ConflictError('The request changed. Reload and retry.', 'DATA_REQUEST_STALE');
  const known = await existingRefs(ctx.env.DB, a.orgId, id);
  const fresh =
    row.user_id || row.contact_email
      ? await matchPasses(ctx.env.DB, a.orgId, { userId: row.user_id, email: row.contact_email })
      : [];
  const fresher = (await passRefs(ctx.env, a.orgId, fresh)).filter((r) => !known.has(r.ref));
  // A pass another open request of this kind already holds stays with that one.
  const taken = await takenRefs(
    ctx.env.DB,
    a.orgId,
    row.kind,
    fresher.map((r) => r.ref),
    id,
  );
  const added = fresher.filter((r) => !taken.has(r.ref));
  await snapshot(ctx, a, id, added);
  const passes = known.size + added.length;
  if (row.kind === 'erasure') {
    await approveGrant(ctx, a, id, rowVersion, { kind: 'erasure', passes }).commit();
    await ctx.env.JOBS.send({ kind: 'data_request.erase', requestId: id });
  } else {
    const key = await writeSubjectExport(
      ctx,
      a.orgId,
      id,
      await snapshotPassIds(ctx.env.DB, a.orgId, id),
    );
    await exportDoneGrant(ctx, a, id, rowVersion, key, { kind: 'export', passes }).commit();
  }
  return viewOne(ctx, a.orgId, id, true);
}

export async function declineDataRequest(
  ctx: ServiceContext,
  a: TenantPassWrite,
  id: string,
  body: z.infer<typeof DeclineDataRequestSchema>,
): Promise<DataRequest> {
  const row = open(await getRequest(ctx.env.DB, a.orgId, id));
  await declineGrant(ctx, a, id, body.reason, body.message, {
    kind: row.kind,
    reason: body.reason,
  }).commit();
  return viewOne(ctx, a.orgId, id, true);
}

export async function withdrawDataRequest(
  ctx: ServiceContext,
  a: TenantPassWrite,
  id: string,
): Promise<DataRequest> {
  const found = await getRequest(ctx.env.DB, a.orgId, id);
  const inGrace = found !== null && graceEnd(found, ctx.clock.now()) !== null;
  const row = found && inGrace ? found : open(found);
  await withdrawGrant(ctx, a, id, { kind: row.kind }, inGrace).commit();
  return viewOne(ctx, a.orgId, id, true);
}

export async function extendDataRequest(
  ctx: ServiceContext,
  a: TenantPassWrite,
  id: string,
  body: z.infer<typeof ExtendDataRequestSchema>,
): Promise<DataRequest> {
  const row = await getRequest(ctx.env.DB, a.orgId, id);
  if (!row) throw notFound();
  if (!OPEN_STATES.includes(row.state))
    throw new ConflictError('This request is closed.', 'DATA_REQUEST_STATE');
  if (row.extended_at !== null)
    throw new ConflictError('This request was already extended.', 'DATA_REQUEST_EXTENDED');
  await extendGrant(ctx, a, id, { dueAt: row.due_at, days: body.days }, body.message, {
    kind: row.kind,
    days: body.days,
  }).commit();
  return viewOne(ctx, a.orgId, id, true);
}

/** The retention receipt the erase job wrote for this request. */
export async function dataRequestReceipt(ctx: ServiceContext, orgId: string, id: string) {
  const receipt = (await receiptIds(ctx.env.DB, orgId, [id])).get(id);
  if (!receipt) throw new NotFoundError('No receipt yet.', 'DATA_REQUEST_NO_RECEIPT');
  return receiptFile(ctx, orgId, receipt);
}
