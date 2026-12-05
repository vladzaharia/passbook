import type { StatementKind, StatementStatus } from '../contracts/billing-statements.ts';

/** The ten things an admin does to a statement. The last five of the collection group are admin-made facts. */
export const STATEMENT_ACTIONS = [
  'approve',
  'rerate',
  'issue',
  'mark_invoiced',
  'mark_paid',
  'mark_failed',
  'write_off',
  'refund',
  'void',
  'reissue',
] as const;
export type StatementAction = (typeof STATEMENT_ACTIONS)[number];

/** Why an action is refused; each is a stable API code. */
export type Refusal =
  | 'STATEMENT_NOT_ACTIONABLE'
  | 'STATEMENT_PAID'
  | 'STATEMENT_REISSUED'
  | 'PROVIDER_REMOTE_STATE'
  | 'INVOICE_NOT_READY';

/** The invoice ref ranks: only the outbox (below 10) and applied events (10 and up) move it. */
export const INVOICE_RANK = {
  draft: 0,
  awaitingAdmin: 0,
  open: 5,
  finalized: 10,
  failed: 15,
  uncollectible: 20,
  paid: 30,
  void: 30,
} as const;

/** What the machine needs to know about a statement. `invoiceRank` is null while no invoice ref exists. */
export interface StatementFacts {
  status: StatementStatus;
  kind: StatementKind;
  totalMinor: number;
  /** The provider holds invoice state itself (a capability, never the provider id). */
  remoteState: boolean;
  invoiceRank: number | null;
  /** Another statement already replaces this one. */
  replaced: boolean;
}

/** The collection facts a collector reports; an admin mints the same five on a manual invoice. */
export type CollectionEvent =
  | 'invoice.finalized'
  | 'invoice.payment_failed'
  | 'invoice.paid'
  | 'invoice.uncollectible'
  | 'payment.refunded';

export interface CollectionStep {
  /** The `billing_statement_actions.action` the fact is logged as. */
  action: 'invoiced' | 'payment_failed' | 'paid' | 'written_off' | 'refunded';
  from: readonly StatementStatus[];
  to: StatementStatus;
  /** Whether the statement revision moves. */
  bumps: boolean;
  /** The ref must sit below this rank; the fact moves it to `rankTo`. A refund has none (the payment entity). */
  rank: { below: number; to: number } | null;
}

/** The collection rows of the state machine, shared by the admin batch and the webhook apply. */
export const COLLECTION_STEPS: Readonly<Record<CollectionEvent, CollectionStep>> = {
  'invoice.finalized': {
    action: 'invoiced',
    from: ['issued'],
    to: 'issued',
    bumps: false,
    rank: { below: INVOICE_RANK.finalized, to: INVOICE_RANK.finalized },
  },
  'invoice.payment_failed': {
    action: 'payment_failed',
    from: ['issued'],
    to: 'issued',
    bumps: false,
    rank: { below: INVOICE_RANK.uncollectible, to: INVOICE_RANK.failed },
  },
  'invoice.paid': {
    action: 'paid',
    from: ['issued', 'uncollectible'],
    to: 'paid',
    bumps: true,
    rank: { below: INVOICE_RANK.paid, to: INVOICE_RANK.paid },
  },
  'invoice.uncollectible': {
    action: 'written_off',
    from: ['issued'],
    to: 'uncollectible',
    bumps: true,
    rank: { below: INVOICE_RANK.uncollectible, to: INVOICE_RANK.uncollectible },
  },
  'payment.refunded': {
    action: 'refunded',
    from: ['paid'],
    to: 'paid',
    bumps: false,
    rank: null,
  },
};

const ADMIN_EVENT: Partial<Record<StatementAction, CollectionEvent>> = {
  mark_invoiced: 'invoice.finalized',
  mark_failed: 'invoice.payment_failed',
  mark_paid: 'invoice.paid',
  write_off: 'invoice.uncollectible',
  refund: 'payment.refunded',
};

export interface Step {
  from: readonly StatementStatus[];
  to: StatementStatus;
  bumps: boolean;
}

export type Check =
  | { ok: true; step: Step; event: CollectionEvent | null }
  | { ok: false; code: Refusal };

const refuse = (code: Refusal): Check => ({ ok: false, code });
const ok = (step: Step, event: CollectionEvent | null = null): Check => ({ ok: true, step, event });

const VOIDABLE: readonly StatementStatus[] = ['rated', 'approved', 'issued', 'uncollectible'];
const REISSUABLE: readonly StatementStatus[] = [...VOIDABLE, 'void'];

/** Whether `action` may run on a statement with these facts, and the step it takes. */
export function checkAction(action: StatementAction, f: StatementFacts): Check {
  const wrongStatus = refuse('STATEMENT_NOT_ACTIONABLE');
  switch (action) {
    case 'approve':
      return f.status === 'rated'
        ? ok({ from: ['rated'], to: 'approved', bumps: true })
        : wrongStatus;
    case 'rerate':
      return f.status === 'rated' && f.kind === 'period'
        ? ok({ from: ['rated'], to: 'rated', bumps: true })
        : wrongStatus;
    case 'issue':
      return f.status === 'approved'
        ? ok({ from: ['approved'], to: f.totalMinor === 0 ? 'paid' : 'issued', bumps: true })
        : wrongStatus;
    case 'void':
      if (f.status === 'paid') return refuse('STATEMENT_PAID');
      return VOIDABLE.includes(f.status)
        ? ok({ from: VOIDABLE, to: 'void', bumps: true })
        : wrongStatus;
    case 'reissue':
      if (f.status === 'paid') return refuse('STATEMENT_PAID');
      if (f.kind === 'credit_note' || !REISSUABLE.includes(f.status)) return wrongStatus;
      if (f.replaced) return refuse('STATEMENT_REISSUED');
      return ok(
        f.status === 'void'
          ? { from: ['void'], to: 'void', bumps: false }
          : { from: VOIDABLE, to: 'void', bumps: true },
      );
    default: {
      const event = ADMIN_EVENT[action];
      if (!event) return wrongStatus;
      const step = COLLECTION_STEPS[event];
      if (!step.from.includes(f.status)) return wrongStatus;
      if (f.remoteState) return refuse('PROVIDER_REMOTE_STATE');
      if (f.invoiceRank === null) return refuse('INVOICE_NOT_READY');
      if (step.rank && f.invoiceRank >= step.rank.below) return wrongStatus;
      return ok({ from: step.from, to: step.to, bumps: step.bumps }, event);
    }
  }
}

/** The actions the statement offers now. The detail DTO's `allowedActions` is this list. */
export const statementActions = (f: StatementFacts): StatementAction[] =>
  STATEMENT_ACTIONS.filter((a) => checkAction(a, f).ok);
