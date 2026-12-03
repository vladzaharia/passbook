import type { StatementResult } from '../../../shared/billing/rate/rate-statement.ts';
import { idem } from '../../billing/idem.ts';
import type { Actor } from '../../platform/actor.ts';
import { grant } from '../../platform/authority.ts';
import { exists, type GrantCond, notExists } from '../../platform/authority-cond.ts';
import type { Grant } from '../../platform/authority-grant.ts';
import { BILLING_STATEMENT_ISSUE_PURPOSE } from '../../platform/authority-restricted/billing-collection.ts';
import { all, first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import type { AuditEntry } from '../audit/types.ts';
import {
  type CreditChange,
  creditsApplied,
  creditsSpent,
  voidApplications,
} from './repo-credit-ledger.ts';
import { insertStatement, type NewStatement } from './repo-statement-write.ts';
import { factKey } from './statement-facts.ts';

const LINEAGE = { lineage: 'STATEMENT_CONFLICT' } as const;

const actorOf = (a: Actor) => ({ kind: a.actorType, id: a.actorId });

export interface VoidStep {
  orgId: string;
  id: string;
  from: 'rated' | 'approved' | 'issued' | 'uncollectible';
  revision: number;
  totalMinor: number;
  now: number;
  /** One change per unrevoked credit the statement holds; `to - from` is what it gets back. */
  giveBack: readonly CreditChange[];
  /** Held credits revoked since: reversed with no give-back. */
  revoked: readonly string[];
  reason?: string | undefined;
  note?: string | undefined;
  /** Set when the invoice exists at the provider (issued or uncollectible): the void is queued for it. */
  provider?: string | undefined;
}

interface ActionRow {
  orgId: string;
  statementId: string;
  action: 'void' | 'reissue';
  fromStatus: string;
  toStatus: string;
  fromRevision: number;
  toRevision: number;
  totalMinor: number;
  reason?: string | undefined;
  note?: string | undefined;
  relatedId?: string | undefined;
  now: number;
}

function insertAction(
  g: Grant,
  ctx: Pick<ServiceContext, 'ids'>,
  a: ActionRow,
  admin: Actor,
  gate: GrantCond[],
): void {
  const who = actorOf(admin);
  g.insertSelect(
    'billing_statement_actions',
    [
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
      'reason',
      'note',
      'source',
      'actor_kind',
      'actor_id',
      'related_id',
      'created_at',
    ],
    [
      a.orgId,
      ctx.ids.id(),
      a.statementId,
      a.action,
      a.action === 'void' ? factKey.void : factKey.reissue,
      a.fromStatus,
      a.toStatus,
      a.fromRevision,
      a.toRevision,
      a.totalMinor,
      a.reason ?? null,
      a.note ?? null,
      'admin',
      who.kind,
      who.id,
      a.relatedId ?? null,
      a.now,
    ],
    { when: gate },
  );
}

/**
 * The void steps: the compare-and-set to `void`, the applications reversed and the credits given back, the provider
 * void queued, and the `void` action row. Returns the new revision.
 */
function voidSteps(
  g: Grant,
  ctx: Pick<ServiceContext, 'ids'>,
  v: VoidStep,
  admin: Actor,
  keepBalance = false,
): number {
  const next = v.revision + 1;
  g.update('billing_statements', {
    set: { status: 'void', settled_at: v.now },
    inc: ['revision'],
    where: { org_id: v.orgId, id: v.id, status: v.from, revision: v.revision },
    require: 'one',
  });
  const gate = [exists('billing_statements', { org_id: v.orgId, id: v.id, revision: next })];
  voidApplications(g, {
    statementId: v.id,
    giveBack: v.giveBack,
    revoked: v.revoked,
    now: v.now,
    gate,
    orgId: v.orgId,
    keepBalance,
  });
  if (v.provider) {
    const key = idem.invoiceVoid(v.id);
    const provider = v.provider;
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
      [v.orgId, ctx.ids.id(), provider, 'invoice.void', v.id, next, key, v.now, v.now, v.now],
      { when: [...gate, notExists('billing_outbox', { idempotency_key: key, provider })] },
    );
  }
  insertAction(
    g,
    ctx,
    {
      orgId: v.orgId,
      statementId: v.id,
      action: 'void',
      fromStatus: v.from,
      toStatus: 'void',
      fromRevision: v.revision,
      toRevision: next,
      totalMinor: v.totalMinor,
      reason: v.reason,
      note: v.note,
      now: v.now,
    },
    admin,
    gate,
  );
  return next;
}

/** `platform.billing.statement_issue` (void): the step, its action row and its audit row in one batch. */
export async function commitVoid(
  ctx: ServiceContext,
  admin: Actor,
  v: VoidStep,
  audit: AuditEntry,
): Promise<void> {
  const g = grant(ctx, {
    purpose: BILLING_STATEMENT_ISSUE_PURPOSE,
    principal: admin.principal,
    target: v.orgId,
    codes: LINEAGE,
  });
  voidSteps(g, ctx, v, admin);
  grantedAudit(g, ctx, audit);
  await g.commit();
}

/**
 * The give-back and the new spend as one change per credit: a compare-and-set reads the balance before the batch, so
 * two writes to one credit cannot be chained. A held credit ends at what it was given back less what the new
 * statement applies of it.
 */
function netCredits(giveBack: readonly CreditChange[], result: StatementResult): CreditChange[] {
  const applied = creditsApplied(result);
  const held = new Set(giveBack.map((c) => c.id));
  return [
    ...giveBack.map((c) => ({ ...c, to: c.to - (applied.get(c.id) ?? 0) })),
    ...creditsSpent(result).filter((c) => !held.has(c.id)),
  ].filter((c) => c.from !== c.to);
}

export interface Reissue {
  /** The source: void already (`void` is null) or voided in the same batch. */
  void: VoidStep | null;
  orgId: string;
  id: string;
  /** The source's status and revision after the void steps. */
  status: 'void';
  revision: number;
  totalMinor: number;
  note?: string | undefined;
  now: number;
  replacement: NewStatement;
}

/**
 * `platform.billing.statement_issue` (reissue): the void steps if the source is not void yet, then the replacement
 * (`rated`, which spends the credits the void gave back) and the `reissue` action row, all in one batch.
 */
export async function commitReissue(
  ctx: ServiceContext,
  admin: Actor,
  r: Reissue,
  audit: AuditEntry,
): Promise<void> {
  const g = grant(ctx, {
    purpose: BILLING_STATEMENT_ISSUE_PURPOSE,
    principal: admin.principal,
    target: r.orgId,
    codes: LINEAGE,
  });
  const revision = r.void ? voidSteps(g, ctx, r.void, admin, true) : r.revision;
  const credits = r.void ? netCredits(r.void.giveBack, r.replacement.result) : undefined;
  insertStatement(g, { ...r.replacement, orgId: r.orgId, credits }, () => ctx.ids.id());
  insertAction(
    g,
    ctx,
    {
      orgId: r.orgId,
      statementId: r.id,
      action: 'reissue',
      fromStatus: 'void',
      toStatus: 'void',
      fromRevision: revision,
      toRevision: revision,
      totalMinor: r.totalMinor,
      note: r.note,
      relatedId: r.replacement.id,
      now: r.now,
    },
    admin,
    [exists('billing_statements', { org_id: r.orgId, id: r.replacement.id, revision: 0 })],
  );
  grantedAudit(g, ctx, audit);
  await g.commit();
}

/** Whether a replacement of the statement exists already. */
export const isReplaced = async (db: D1Database, orgId: string, id: string): Promise<boolean> =>
  !!(await first(
    db,
    'SELECT 1 AS one FROM billing_statements WHERE org_id = ? AND replaces_id = ? LIMIT 1',
    [orgId, id],
  ));

/** What the credits a statement holds are now: each unrevoked one gets its amount back, a revoked one stays 0. */
export async function heldCreditState(
  db: D1Database,
  held: ReadonlyMap<string, number>,
): Promise<{ giveBack: CreditChange[]; revoked: string[] }> {
  const ids = [...held.keys()];
  if (ids.length === 0) return { giveBack: [], revoked: [] };
  const rows = await all<{ id: string; remaining_minor: number; revoked_at: number | null }>(
    db,
    `SELECT id, remaining_minor, revoked_at FROM billing_credits WHERE id IN (${ids.map(() => '?').join(',')})`,
    ids,
  );
  const giveBack: CreditChange[] = [];
  const revoked: string[] = [];
  for (const r of rows) {
    if (r.revoked_at !== null) revoked.push(r.id);
    else
      giveBack.push({
        id: r.id,
        from: r.remaining_minor,
        to: r.remaining_minor + (held.get(r.id) ?? 0),
      });
  }
  return { giveBack, revoked };
}

/** The newest revision that carries lines: approve and issue bump the statement past it. */
export const lastLineRevision = async (db: D1Database, id: string): Promise<number> =>
  (
    await first<{ r: number | null }>(
      db,
      'SELECT MAX(statement_revision) AS r FROM billing_statement_lines WHERE statement_id = ?',
      [id],
    )
  )?.r ?? 0;

/** The `reissue` the next statement of this month and kind takes. */
export const nextReissue = async (
  db: D1Database,
  orgId: string,
  kind: string,
  periodKey: string,
): Promise<number> =>
  ((
    await first<{ r: number | null }>(
      db,
      'SELECT MAX(reissue) AS r FROM billing_statements WHERE org_id = ? AND kind = ? AND period_key = ?',
      [orgId, kind, periodKey],
    )
  )?.r ?? -1) + 1;
