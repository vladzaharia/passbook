import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { runProviderConformance } from '../../billing/conformance.ts';
import manual from '../../billing/providers/manual/index.ts';
import { all } from '../../platform/db.ts';
import {
  type EffectsKit,
  effectsKit,
  land,
  tpEvent,
  tpIssued,
} from './inbound-effects-test-fixtures.ts';
import { dayOf } from './statement-collect-dates.ts';
import { dbOf, issued, pay } from './statement-collect-test-fixtures.ts';
import { post, sUrl, ZONE } from './statement-test-fixtures.ts';

let e: EffectsKit;
beforeAll(async () => {
  e = await effectsKit();
}, 30_000);
afterAll(() => e.restore());

const DAY = 86_400_000;
type Row = Record<string, unknown>;

/** Ids, refs, sources and timestamps vary by path; a timestamp keeps only whether it is set. */
const SOURCE_KEYS =
  /^(id|org_id|statement_id|credit_id|related_id|inbound_event_id|provider|source|actor_kind|actor_id|remote_id|remote_invoice_id|reference|number|reason|note|period_key|period_start_ms|period_end_ms|rating_input_hash|evidence_json)$/;
const comparable = (r: Row, total: unknown): Row =>
  Object.fromEntries(
    Object.entries(r)
      .filter(([k]) => !SOURCE_KEYS.test(k))
      .map(([k, v]) => [k, /(_at|_on)$/.test(k) ? v !== null : v === total ? 'TOTAL' : v]),
  );

async function rowsOf(sid: string) {
  const db = dbOf(e.k);
  const q = (table: string) =>
    all<Row>(db, `SELECT * FROM ${table} WHERE statement_id = ? ORDER BY rowid`, [sid]);
  const [statements, invoices, payments, applications, actions] = await Promise.all([
    all<Row>(db, 'SELECT * FROM billing_statements WHERE id = ?', [sid]),
    q('billing_invoices'),
    q('billing_payments'),
    q('billing_credit_applications'),
    q('billing_statement_actions'),
  ]);
  return { statements, invoices, payments, applications, actions };
}

/** The two statements rate different periods, so amounts equal to the statement total compare as TOTAL. */
const shape = (t: Awaited<ReturnType<typeof rowsOf>>) =>
  Object.fromEntries(
    Object.entries(t).map(([k, rows]) => [
      k,
      rows.map((r) => comparable(r, t.statements[0]?.total_minor)),
    ]),
  );

runProviderConformance('manual', {
  definition: manual,
  env: {
    fetch: vi.fn(() => {
      throw new Error('manual makes no network calls');
    }),
    secret: () => undefined,
    log: {
      debug() {},
      info() {},
      warn() {},
      error() {},
      child() {
        return this;
      },
    },
  },
  now: 1_800_000_000_000,
});

describe('swapping the collection path', () => {
  it('a lifecycle ends the same through admin actions and through test-provider webhooks', async () => {
    const m = await issued(e.k);
    const due = dayOf(e.k.rk.kit.clock.now() + 14 * DAY, ZONE);
    const inv = await post(e.k, sUrl(m.sid, '/mark-invoiced'), m.admin, {
      revision: m.revision,
      number: 'INV-SWAP-1',
      dueDate: due,
    });
    expect(inv.status).toBe(200);
    expect((await pay(e.k, m)).status).toBe(200);

    const t = await tpIssued(e);
    await land(
      e,
      tpEvent(e, t, 'invoice.finalized', {
        remoteInvoiceId: t.invoice,
        statementId: t.sid,
        number: 'INV-SWAP-2',
        dueAt: e.k.rk.kit.clock.now() + 14 * DAY,
        totalMinor: t.total,
      }),
    );
    const paid = await land(
      e,
      tpEvent(e, t, 'invoice.paid', {
        remoteInvoiceId: t.invoice,
        paidMinor: t.total,
        paidAt: e.k.rk.kit.clock.now(),
        remotePaymentId: 'pay_swap',
      }),
    );
    expect(paid.state).toBe('applied');

    const a = await rowsOf(m.sid);
    const b = await rowsOf(t.sid);
    expect(a.statements[0]?.status).toBe('paid');
    expect(a.actions.length).toBeGreaterThan(2);
    expect(a.payments).toHaveLength(1);
    expect(a.actions.map((r) => r.source)).toContain('admin');
    expect(b.actions.map((r) => r.source)).toContain('webhook');
    expect(shape(b)).toEqual(shape(a));
  });
});
