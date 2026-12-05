import { idem } from '../../billing/idem.ts';
import type { Actor } from '../../platform/actor.ts';
import { grant } from '../../platform/authority.ts';
import { exists, notExists } from '../../platform/authority-cond.ts';
import type { Grant } from '../../platform/authority-grant.ts';
import {
  BILLING_STATEMENT_ISSUE_PURPOSE,
  BILLING_STATEMENT_REVIEW_PURPOSE,
} from '../../platform/authority-restricted/billing-collection.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import type { AuditEntry } from '../audit/types.ts';
import type { Scalar } from './repo-statement-lines.ts';
import { type Rerate, rerateStatement } from './repo-statement-write.ts';
import { factKey } from './statement-facts.ts';

const LINEAGE = { lineage: 'STATEMENT_CONFLICT' } as const;

/** The admin behind the write, as the action row records it. */
const actorOf = (a: Actor) => ({ kind: a.actorType, id: a.actorId });

export interface Advance {
  orgId: string;
  id: string;
  action: 'approve' | 'issue';
  from: 'rated' | 'approved';
  to: 'approved' | 'issued' | 'paid';
  /** The revision the admin saw; the compare-and-set matches it. */
  revision: number;
  totalMinor: number;
  now: number;
  /** The columns the step sets beside the status (`approved_at`, `issued_at`, `settled_at`, `note`). */
  set: Record<string, number | string>;
  note?: string | undefined;
  /** Issue of a non-zero total: the provider the statement is submitted to. */
  outbox?: { provider: string };
}

/**
 * One forward step of a statement: a compare-and-set on the status and the revision the admin saw (it must match one
 * row or the whole batch aborts as `STATEMENT_CONFLICT`), then its action row, gated on the new revision.
 */
function advance(g: Grant, ctx: Pick<ServiceContext, 'ids'>, a: Advance, admin: Actor): number {
  const next = a.revision + 1;
  g.update('billing_statements', {
    set: { status: a.to, ...a.set },
    inc: ['revision'],
    where: { org_id: a.orgId, id: a.id, status: a.from, revision: a.revision },
    require: 'one',
  });
  const gate = [exists('billing_statements', { org_id: a.orgId, id: a.id, revision: next })];
  const who = actorOf(admin);
  const cols = [
    'org_id',
    'id',
    'statement_id',
    'action',
    'fact_key',
    'from_status',
    'to_status',
    'from_revision',
    'to_revision',
    'total_minor',
    'note',
    'source',
    'actor_kind',
    'actor_id',
    'created_at',
  ];
  const vals: Scalar[] = [
    a.orgId,
    ctx.ids.id(),
    a.id,
    a.action,
    a.action === 'approve' ? factKey.approve : factKey.issue,
    a.from,
    a.to,
    a.revision,
    next,
    a.totalMinor,
    a.note ?? null,
    'admin',
    who.kind,
    who.id,
    a.now,
  ];
  g.insertSelect('billing_statement_actions', cols, vals, { when: gate });
  if (a.outbox) enqueueSubmit(g, ctx, a, next, a.outbox.provider);
  return next;
}

/**
 * The provider's two calls for an issued statement: submit the lines, then finalize the invoice. Each is
 * keyed by the statement and revision, so a repeat of the same issue adds nothing. The finalize sorts after the submit
 * (its `created_at` is one later), because a subject runs in order.
 */
function enqueueSubmit(
  g: Grant,
  ctx: Pick<ServiceContext, 'ids'>,
  a: Advance,
  revision: number,
  provider: string,
): void {
  const ops = [
    ['statement.submit', idem.statementSubmit(a.id, revision), a.now],
    ['invoice.finalize', idem.invoiceFinalize(a.id, revision), a.now + 1],
  ] as const;
  for (const [op, key, at] of ops)
    g.insertSelect(
      'billing_outbox',
      [
        'org_id',
        'id',
        'provider',
        'op',
        'subject_id',
        'subject_revision',
        'idempotency_key',
        'next_at',
        'created_at',
        'updated_at',
      ],
      [a.orgId, ctx.ids.id(), provider, op, a.id, revision, key, a.now, at, at],
      { when: [notExists('billing_outbox', { idempotency_key: key, provider })] },
    );
}

/** `platform.billing.statement_review` (approve): the step, its action row and its audit row in one batch. */
export async function commitApprove(
  ctx: ServiceContext,
  admin: Actor,
  a: Advance,
  audit: AuditEntry,
): Promise<void> {
  const g = grant(ctx, {
    purpose: BILLING_STATEMENT_REVIEW_PURPOSE,
    principal: admin.principal,
    target: a.orgId,
    codes: LINEAGE,
  });
  advance(g, ctx, a, admin);
  grantedAudit(g, ctx, audit);
  await g.commit();
}

/** `platform.billing.statement_issue` (issue): as approve, and the outbox rows of a statement that has a total. */
export async function commitIssue(
  ctx: ServiceContext,
  admin: Actor,
  a: Advance,
  audit: AuditEntry,
): Promise<void> {
  const g = grant(ctx, {
    purpose: BILLING_STATEMENT_ISSUE_PURPOSE,
    principal: admin.principal,
    target: a.orgId,
    codes: LINEAGE,
  });
  advance(g, ctx, a, admin);
  grantedAudit(g, ctx, audit);
  await g.commit();
}

/** An admin's re-rate: the figures, lines, ledger and `rerate` action row replace the old ones in one batch. */
export async function commitRerate(
  ctx: ServiceContext,
  admin: Actor,
  r: Omit<Rerate, 'named' | 'actor'>,
  audit: AuditEntry,
): Promise<number> {
  const g = grant(ctx, {
    purpose: BILLING_STATEMENT_REVIEW_PURPOSE,
    principal: admin.principal,
    target: r.orgId,
    codes: LINEAGE,
  });
  const next = rerateStatement(g, { ...r, named: true, actor: actorOf(admin) }, () => ctx.ids.id());
  grantedAudit(g, ctx, audit);
  await g.commit();
  return next;
}
