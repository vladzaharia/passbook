import { type Grant, grant } from '../../platform/authority.ts';
import { gt, inList } from '../../platform/authority-expr.ts';
import type { SqlValue } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import type { AuditEntry } from '../audit/types.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { capabilityChecks, tenantPrincipal } from '../passes/repo-authority.ts';
import { OPEN_STATES } from './repo.ts';

const CODES = { lineage: 'DATA_REQUEST_STALE', stale: 'DATA_REQUEST_STALE' } as const;
/** `data_request_passes` takes four bound values a row; a statement carries at most 40. */
export const REF_CHUNK = 10;

export interface PassRef {
  ref: string;
  id: string;
  /** Keyed digest of who held the pass when it was listed; the erase job leaves a pass that moved on. */
  fence: string | null;
}

export const actorKey = (a: TenantPassWrite) =>
  a.kind === 'session' ? `u:${a.userId}` : `k:${a.keyId}`;

export const auditActor = (a: TenantPassWrite) =>
  a.kind === 'session'
    ? ({ actorType: 'user', actorId: a.userId } as const)
    : ({ actorType: 'api_key', actorId: a.keyId } as const);

function base(
  ctx: ServiceContext,
  a: TenantPassWrite,
  action: string,
  target: string,
  tables: readonly string[],
): Grant {
  return grant(ctx, {
    purpose: `org.data_request.${action}`,
    principal: tenantPrincipal(a),
    checks: capabilityChecks(a),
    target,
    codes: CODES,
    tables,
  });
}

const addRefs = (g: Grant, requestId: string, refs: PassRef[]) => {
  if (refs.length === 0) return;
  g.insertJoined('data_request_passes', {
    parents: { request_id: requestId },
    columns: ['pass_ref', 'pass_id', 'scrub_id', 'fence'],
    rows: refs.map((r): SqlValue[] => [r.ref, r.id, r.id, r.fence]),
  });
};

export interface NewRequest {
  id: string;
  kind: 'export' | 'erasure';
  contactEmail: string | null;
  subjectKey: string;
  verifiedBy: string;
  note: string | null;
  now: number;
  dueAt: number;
}

/** The request and the first slice of its pass snapshot, with its audit row, in one batch. */
export function createGrant(
  ctx: ServiceContext,
  a: TenantPassWrite,
  row: NewRequest,
  first: PassRef[],
  detail: Record<string, unknown>,
): Grant {
  const g = base(ctx, a, 'create', row.id, ['data_requests', 'data_request_passes']);
  g.insertSelect(
    'data_requests',
    [
      'id',
      'contact_email',
      'kind',
      'state',
      'note',
      'created_at',
      'due_at',
      'row_version',
      'subject_key',
      'verified_by',
    ],
    [
      row.id,
      row.contactEmail,
      row.kind,
      'open',
      row.note,
      row.now,
      row.dueAt,
      0,
      row.subjectKey,
      row.verifiedBy,
    ],
  );
  addRefs(g, row.id, first);
  grantedAudit(g, ctx, entry(a, 'create', a.orgId, row.id, detail));
  return g;
}

/** More of the snapshot, in a batch of its own. */
export function snapshotGrant(
  ctx: ServiceContext,
  a: TenantPassWrite,
  requestId: string,
  refs: PassRef[],
): Grant {
  const g = base(ctx, a, 'snapshot', requestId, ['data_request_passes']);
  addRefs(g, requestId, refs);
  return g;
}

const entry = (
  a: TenantPassWrite,
  action: string,
  orgId: string,
  id: string,
  detail: Record<string, unknown>,
): AuditEntry => ({
  orgId,
  ...auditActor(a),
  action: `data_request.${action}`,
  targetType: 'data_request',
  targetId: id,
  detail,
});

/** Moves the request out of `open` or the open states. The email and the holder's note go with the close. */
const CLOSE = (a: TenantPassWrite, now: number) => ({
  closed_at: now,
  closed_by: actorKey(a),
  contact_email: null,
  note: null,
});

export function approveGrant(
  ctx: ServiceContext,
  a: TenantPassWrite,
  id: string,
  rowVersion: number,
  detail: Record<string, unknown>,
): Grant {
  const g = base(ctx, a, 'approve', id, ['data_requests']);
  g.update('data_requests', {
    set: { state: 'erasing', phase: 'passes' },
    inc: ['row_version'],
    where: { id, state: 'open', row_version: rowVersion },
    require: 'one',
  });
  grantedAudit(g, ctx, entry(a, 'approve', a.orgId, id, detail));
  return g;
}

/** An export request ends here: the file is written, the request is done. */
export function exportDoneGrant(
  ctx: ServiceContext,
  a: TenantPassWrite,
  id: string,
  rowVersion: number,
  key: string,
  detail: Record<string, unknown>,
): Grant {
  const g = base(ctx, a, 'approve', id, ['data_requests']);
  g.update('data_requests', {
    set: { state: 'done', export_key: key, ...CLOSE(a, ctx.clock.now()) },
    inc: ['row_version'],
    where: { id, state: 'open', row_version: rowVersion },
    require: 'one',
  });
  grantedAudit(g, ctx, entry(a, 'approve', a.orgId, id, detail));
  return g;
}

export function declineGrant(
  ctx: ServiceContext,
  a: TenantPassWrite,
  id: string,
  reason: string,
  message: string,
  detail: Record<string, unknown>,
): Grant {
  const g = base(ctx, a, 'decline', id, ['data_requests']);
  g.update('data_requests', {
    set: {
      state: 'declined',
      decline_reason: reason,
      response: message,
      ...CLOSE(a, ctx.clock.now()),
    },
    inc: ['row_version'],
    where: { id, state: 'open' },
    require: 'one',
  });
  grantedAudit(g, ctx, entry(a, 'decline', a.orgId, id, detail));
  return g;
}

/** An open request, or (`inGrace`) an erasure whose grace has not ended and whose job has not started. */
export function withdrawGrant(
  ctx: ServiceContext,
  a: TenantPassWrite,
  id: string,
  detail: Record<string, unknown>,
  inGrace = false,
): Grant {
  const g = base(ctx, a, 'withdraw', id, ['data_requests']);
  g.update('data_requests', {
    set: { state: 'withdrawn', ...CLOSE(a, ctx.clock.now()) },
    inc: ['row_version'],
    where: inGrace
      ? {
          id,
          state: 'erasing',
          phase: 'passes',
          erase_last_at: null,
          erase_lease_until: gt(ctx.clock.now()),
        }
      : { id, state: 'open' },
    require: 'one',
  });
  grantedAudit(g, ctx, entry(a, 'withdraw', a.orgId, id, detail));
  return g;
}

/** Once: `extended_at` must still be empty, and the due date unchanged since it was read. */
export function extendGrant(
  ctx: ServiceContext,
  a: TenantPassWrite,
  id: string,
  from: { dueAt: number; days: number },
  message: string,
  detail: Record<string, unknown>,
): Grant {
  const g = base(ctx, a, 'extend', id, ['data_requests']);
  g.update('data_requests', {
    set: {
      extended_at: ctx.clock.now(),
      due_at: from.dueAt + from.days * 86_400_000,
      response: message,
    },
    inc: ['row_version'],
    where: { id, extended_at: null, due_at: from.dueAt, state: inList([...OPEN_STATES]) },
    require: 'one',
  });
  grantedAudit(g, ctx, entry(a, 'extend', a.orgId, id, detail));
  return g;
}
