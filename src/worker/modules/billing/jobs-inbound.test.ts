import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BillingInboundEvent } from '../../../shared/contracts/billing-provider.ts';
import { all, first, run } from '../../platform/db.ts';
import { type HooksKit, hooksKit, PROVIDER } from './billing-hooks-test-fixtures.ts';
import { receiveBillingWebhook } from './inbound.ts';
import { applyInboundEvent, inboundRetention, sweepInbound } from './jobs-inbound.ts';

let k: HooksKit;
beforeAll(async () => {
  k = await hooksKit();
}, 30_000);
afterAll(() => k.restore());

const clock = () => k.rk.kit.clock;
const db = () => k.ctx.env.DB;
let seq = 0;

async function seedRefs(orgId: string, invoice: string, status = 'open', rank = 10) {
  const now = clock().now();
  for (const [entity, remote, st, rk] of [
    ['customer', `cus_${orgId}`, null, 0],
    ['invoice', invoice, status, rank],
  ] as const)
    await run(
      db(),
      `INSERT INTO billing_provider_refs (id, org_id, provider, entity, local_id, remote_id, remote_status,
         status_rank, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        k.rk.kit.fx.ids.id(),
        orgId,
        PROVIDER,
        entity,
        entity === 'customer' ? orgId : `st-${invoice}`,
        remote,
        st,
        rk,
        now,
        now,
      ],
    );
}

const base = (orgId: string, invoice: string) => ({
  remoteEventId: `ev-${++seq}`,
  occurredAt: clock().now(),
  remoteCustomerId: `cus_${orgId}`,
  remoteInvoiceId: invoice,
});
const paid = (orgId: string, invoice: string): BillingInboundEvent => ({
  type: 'invoice.paid',
  ...base(orgId, invoice),
  paidMinor: 100,
  paidAt: clock().now(),
  remotePaymentId: `pay-${seq}`,
});
const failed = (orgId: string, invoice: string): BillingInboundEvent => ({
  type: 'invoice.payment_failed',
  ...base(orgId, invoice),
  reason: 'declined',
});
const voided = (orgId: string, invoice: string): BillingInboundEvent => ({
  type: 'invoice.voided',
  ...base(orgId, invoice),
});

/** Delivers one event through the verified path and returns its stored id. */
async function deliver(event: BillingInboundEvent): Promise<string> {
  const body = new TextEncoder().encode(
    JSON.stringify({ id: event.remoteEventId, events: [event] }),
  );
  await receiveBillingWebhook(k.ctx, PROVIDER, new Headers({ 'x-test-signature': 'ok' }), body);
  const row = await first<{ id: string }>(
    db(),
    'SELECT id FROM billing_inbound_events WHERE provider = ? AND remote_event_id = ?',
    [PROVIDER, event.remoteEventId],
  );
  if (!row) throw new Error('event not stored');
  return row.id;
}

const stateOf = async (id: string) =>
  (await first<{ state: string; outcome_code: string | null; org_id: string | null }>(
    db(),
    'SELECT state, outcome_code, org_id FROM billing_inbound_events WHERE id = ?',
    [id],
  )) as { state: string; outcome_code: string | null; org_id: string | null };
const refOf = (invoice: string) =>
  first<{ remote_status: string; status_rank: number }>(
    db(),
    "SELECT remote_status, status_rank FROM billing_provider_refs WHERE entity = 'invoice' AND remote_id = ?",
    [invoice],
  );

/** Every billing table and the audit log, as one comparable string. */
async function snapshot(): Promise<string> {
  const tables = await all<{ name: string }>(
    db(),
    "SELECT name FROM sqlite_master WHERE type = 'table' AND (name LIKE 'billing\\_%' ESCAPE '\\' OR name = 'audit_log') ORDER BY name",
  );
  const parts: string[] = [];
  for (const t of tables)
    parts.push(
      `${t.name}:${JSON.stringify(await all(db(), `SELECT * FROM ${t.name} ORDER BY 1`))}`,
    );
  return parts.join('\n');
}

describe('apply', () => {
  it('moves a ref forward, and a later lower rank is stale', async () => {
    const orgId = await k.org();
    const inv = `in_${orgId}_a`;
    await seedRefs(orgId, inv);
    const p = await deliver(paid(orgId, inv));
    expect(await applyInboundEvent(k.ctx, p)).toBe('applied');
    expect(await refOf(inv)).toEqual({ remote_status: 'paid', status_rank: 30 });
    const f = await deliver(failed(orgId, inv));
    expect(await applyInboundEvent(k.ctx, f)).toBe('stale');
    expect(await refOf(inv)).toEqual({ remote_status: 'paid', status_rank: 30 });
    expect((await stateOf(f)).state).toBe('stale');
    expect((await stateOf(p)).org_id).toBe(orgId);
  });

  it('reports paid then voided as a conflict and keeps the ref', async () => {
    const orgId = await k.org();
    const inv = `in_${orgId}_b`;
    await seedRefs(orgId, inv);
    await applyInboundEvent(k.ctx, await deliver(paid(orgId, inv)));
    const v = await deliver(voided(orgId, inv));
    expect(await applyInboundEvent(k.ctx, v)).toBe('conflict');
    expect(await stateOf(v)).toMatchObject({
      state: 'conflict',
      outcome_code: 'BILLING_INBOUND_CONFLICT',
    });
    expect((await refOf(inv))?.remote_status).toBe('paid');
  });

  it('is a no-op when applied again, forced or not: no table changes and no audit row', async () => {
    const orgId = await k.org();
    const inv = `in_${orgId}_c`;
    await seedRefs(orgId, inv);
    const ids = [
      await deliver(paid(orgId, inv)),
      await deliver(failed(orgId, inv)),
      await deliver(voided(orgId, inv)),
    ];
    for (const id of ids) await applyInboundEvent(k.ctx, id);
    const before = await snapshot();
    for (const id of ids) {
      await applyInboundEvent(k.ctx, id);
      await applyInboundEvent(k.ctx, id, { force: true });
    }
    expect(await snapshot()).toBe(before);
  });

  it('marks an unknown customer and an unhandled type unmatched', async () => {
    const orgId = await k.org();
    const ghost = await deliver({ ...paid(orgId, 'in_ghost'), remoteCustomerId: 'cus_nobody' });
    expect(await applyInboundEvent(k.ctx, ghost)).toBe('unmatched');
    expect((await stateOf(ghost)).outcome_code).toBe('BILLING_CUSTOMER_UNKNOWN');
    await seedRefs(orgId, `in_${orgId}_d`);
    const gone = await deliver({
      type: 'customer.deleted',
      remoteEventId: `ev-${++seq}`,
      occurredAt: clock().now(),
      remoteCustomerId: `cus_${orgId}`,
    });
    expect(await applyInboundEvent(k.ctx, gone)).toBe('unmatched');
    expect((await stateOf(gone)).outcome_code).toBe('BILLING_EVENT_UNHANDLED');
  });
});

describe('sweep and retention', () => {
  it('re-sends events older than a minute that are still received', async () => {
    const orgId = await k.org();
    const id = await deliver(paid(orgId, `in_${orgId}_e`));
    const sent = () =>
      k.rk.kit.queue.sent.filter((m) => (m as { eventId?: string }).eventId === id).length;
    const delivered = sent();
    await sweepInbound(k.ctx);
    expect(sent()).toBe(delivered);
    clock().advance(61_000);
    await sweepInbound(k.ctx);
    expect(sent()).toBe(delivered + 1);
  });

  it('deletes finished unmatched events after 90 days and keeps matched ones', async () => {
    const orgId = await k.org();
    const inv = `in_${orgId}_f`;
    await seedRefs(orgId, inv);
    const ghost = await deliver({ ...paid(orgId, inv), remoteCustomerId: 'cus_nobody2' });
    const kept = await deliver(paid(orgId, inv));
    await applyInboundEvent(k.ctx, ghost);
    await applyInboundEvent(k.ctx, kept);
    clock().advance(91 * 86_400_000);
    await inboundRetention(k.ctx);
    expect(
      await first(db(), 'SELECT id FROM billing_inbound_events WHERE id = ?', [ghost]),
    ).toBeNull();
    expect(
      await first(db(), 'SELECT id FROM billing_inbound_events WHERE id = ?', [kept]),
    ).not.toBeNull();
  });
});
