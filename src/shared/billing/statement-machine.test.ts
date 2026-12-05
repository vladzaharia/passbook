import { describe, expect, it } from 'vitest';
import { STATEMENT_STATUSES } from '../contracts/billing-statements.ts';
import {
  COLLECTION_STEPS,
  checkAction,
  INVOICE_RANK,
  STATEMENT_ACTIONS,
  type StatementAction,
  type StatementFacts,
  statementActions,
} from './statement-machine.ts';

const base: StatementFacts = {
  status: 'rated',
  kind: 'period',
  totalMinor: 41250,
  remoteState: false,
  invoiceRank: 0,
  replaced: false,
};
const at = (status: StatementFacts['status'], rest: Partial<StatementFacts> = {}) => ({
  ...base,
  status,
  ...rest,
});

describe('statement machine, by status', () => {
  const allowed: Record<string, StatementAction[]> = {
    rated: ['approve', 'rerate', 'void', 'reissue'],
    approved: ['issue', 'void', 'reissue'],
    issued: ['mark_invoiced', 'mark_paid', 'mark_failed', 'write_off', 'void', 'reissue'],
    uncollectible: ['mark_paid', 'void', 'reissue'],
    paid: ['refund'],
    void: ['reissue'],
  };
  for (const status of STATEMENT_STATUSES)
    it(`offers the listed actions at ${status}`, () => {
      expect(statementActions(at(status))).toEqual(
        STATEMENT_ACTIONS.filter((a) => allowed[status]?.includes(a)),
      );
    });

  it('refuses a void or reissue of a paid statement with STATEMENT_PAID', () => {
    for (const a of ['void', 'reissue'] as const)
      expect(checkAction(a, at('paid'))).toEqual({ ok: false, code: 'STATEMENT_PAID' });
  });

  it('refuses every action out of order with STATEMENT_NOT_ACTIONABLE', () => {
    expect(checkAction('issue', at('rated'))).toEqual({
      ok: false,
      code: 'STATEMENT_NOT_ACTIONABLE',
    });
    expect(checkAction('approve', at('approved'))).toEqual({
      ok: false,
      code: 'STATEMENT_NOT_ACTIONABLE',
    });
    expect(checkAction('mark_paid', at('rated'))).toEqual({
      ok: false,
      code: 'STATEMENT_NOT_ACTIONABLE',
    });
    expect(checkAction('refund', at('issued'))).toEqual({
      ok: false,
      code: 'STATEMENT_NOT_ACTIONABLE',
    });
  });
});

describe('statement machine, by kind and total', () => {
  it('re-rates only a period statement', () => {
    for (const kind of ['final', 'one_off', 'credit_note'] as const)
      expect(statementActions(at('rated', { kind }))).not.toContain('rerate');
  });

  it('never reissues a credit note', () => {
    expect(statementActions(at('void', { kind: 'credit_note' }))).toEqual([]);
  });

  it('issues a zero total straight to paid and a positive one to issued', () => {
    expect(checkAction('issue', at('approved', { totalMinor: 0 }))).toMatchObject({
      ok: true,
      step: { to: 'paid', bumps: true },
    });
    expect(checkAction('issue', at('approved'))).toMatchObject({
      ok: true,
      step: { to: 'issued' },
    });
  });

  it('refuses a second reissue of one source', () => {
    expect(checkAction('reissue', at('void', { replaced: true }))).toEqual({
      ok: false,
      code: 'STATEMENT_REISSUED',
    });
    expect(checkAction('reissue', at('void'))).toMatchObject({
      ok: true,
      step: { to: 'void', bumps: false },
    });
  });
});

describe('statement machine, collection facts', () => {
  const issued = (invoiceRank: number | null, rest: Partial<StatementFacts> = {}) =>
    at('issued', { invoiceRank, ...rest });

  it('needs an invoice ref, and not a remote-state provider', () => {
    expect(checkAction('mark_invoiced', issued(null))).toEqual({
      ok: false,
      code: 'INVOICE_NOT_READY',
    });
    expect(checkAction('mark_paid', issued(0, { remoteState: true }))).toEqual({
      ok: false,
      code: 'PROVIDER_REMOTE_STATE',
    });
    expect(statementActions(at('paid', { remoteState: true }))).toEqual([]);
  });

  it('walks the ref rank forward only', () => {
    const rank = (a: StatementAction, r: number) => checkAction(a, issued(r)).ok;
    expect(rank('mark_invoiced', INVOICE_RANK.open)).toBe(true);
    expect(rank('mark_invoiced', INVOICE_RANK.finalized)).toBe(false);
    expect(rank('mark_failed', INVOICE_RANK.finalized)).toBe(true);
    expect(rank('mark_failed', INVOICE_RANK.uncollectible)).toBe(false);
    expect(rank('write_off', INVOICE_RANK.failed)).toBe(true);
    expect(rank('write_off', INVOICE_RANK.uncollectible)).toBe(false);
    expect(rank('mark_paid', INVOICE_RANK.uncollectible)).toBe(true);
    expect(rank('mark_paid', INVOICE_RANK.paid)).toBe(false);
  });

  it('pays an uncollectible statement and refunds a paid one without moving its revision', () => {
    expect(checkAction('mark_paid', at('uncollectible', { invoiceRank: 20 }))).toMatchObject({
      ok: true,
      step: { to: 'paid', bumps: true },
    });
    expect(checkAction('refund', at('paid', { invoiceRank: 30 }))).toMatchObject({
      ok: true,
      step: { to: 'paid', bumps: false },
    });
  });

  it('keeps the event table in step with the actions', () => {
    for (const [event, step] of Object.entries(COLLECTION_STEPS))
      expect(step.from.length, event).toBeGreaterThan(0);
  });
});
