import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BillingInboundEvent } from '../../../shared/contracts/billing-provider.ts';
import { all, first, run } from '../../platform/db.ts';
import { type HooksKit, hooksKit, PROVIDER } from './billing-hooks-test-fixtures.ts';
import { receiveBillingWebhook } from './inbound.ts';
import {
  claimInbound,
  finishInbound,
  getInbound,
  INBOUND_LEASE_MS,
  killInbound,
  type RefMirror,
} from './repo-inbound.ts';

let k: HooksKit;
beforeAll(async () => {
  k = await hooksKit();
}, 30_000);
afterAll(() => k.restore());

const clock = () => k.rk.kit.clock;
const db = () => k.ctx.env.DB;
let seq = 0;

async function seedInvoice(orgId: string, invoice: string, status = 'open', rank = 10) {
  const now = clock().now();
  await run(
    db(),
    `INSERT INTO billing_provider_refs (id, org_id, provider, entity, local_id, remote_id, remote_status,
       status_rank, created_at, updated_at) VALUES (?, ?, ?, 'invoice', ?, ?, ?, ?, ?, ?)`,
    [k.rk.kit.fx.ids.id(), orgId, PROVIDER, `st-${invoice}`, invoice, status, rank, now, now],
  );
}

const event = (type: 'invoice.paid' | 'invoice.voided', invoice: string): BillingInboundEvent => {
  const base = {
    remoteEventId: `race-${++seq}`,
    occurredAt: clock().now(),
    remoteCustomerId: 'cus_race',
    remoteInvoiceId: invoice,
  };
  return type === 'invoice.paid'
    ? { type, ...base, paidMinor: 1, paidAt: base.occurredAt, remotePaymentId: `pay-${seq}` }
    : { type, ...base };
};

const deliver = (events: BillingInboundEvent[]) =>
  receiveBillingWebhook(
    k.ctx,
    PROVIDER,
    new Headers({ 'x-test-signature': 'ok' }),
    new TextEncoder().encode(JSON.stringify({ id: `d-${++seq}`, events })),
  );

const idOf = async (remoteEventId: string) =>
  (
    await first<{ id: string }>(
      db(),
      'SELECT id FROM billing_inbound_events WHERE provider = ? AND remote_event_id = ?',
      [PROVIDER, remoteEventId],
    )
  )?.id as string;

const claimed = async (id: string, token: string) => {
  const row = await getInbound(db(), id);
  if (!row) throw new Error('missing');
  expect(await claimInbound(k.ctx, row, token, clock().now())).toBe(true);
  return { ...row, state: 'applying', attempts: row.attempts + 1 };
};

const mirrorOf = (orgId: string, invoice: string, status: string): RefMirror => ({
  provider: PROVIDER,
  entity: 'invoice',
  remoteId: invoice,
  orgId,
  status,
  rank: 30,
  at: clock().now(),
});
const stateOf = (id: string) =>
  first<{ state: string; outcome_code: string | null }>(
    db(),
    'SELECT state, outcome_code FROM billing_inbound_events WHERE id = ?',
    [id],
  );
const refStatus = (invoice: string) =>
  first<{ remote_status: string; status_rank: number }>(
    db(),
    "SELECT remote_status, status_rank FROM billing_provider_refs WHERE entity = 'invoice' AND remote_id = ?",
    [invoice],
  );
const END = { state: 'applied', code: null } as const;

describe('finishInbound lease gate', () => {
  it('a stale holder writes nothing after the lease moved', async () => {
    const orgId = await k.org();
    await seedInvoice(orgId, 'in_stale');
    const ev = event('invoice.paid', 'in_stale');
    await deliver([ev]);
    const id = await idOf(ev.remoteEventId);
    const a = await claimed(id, 'tok-a');
    clock().advance(INBOUND_LEASE_MS + 1);
    await claimed(id, 'tok-b');
    const out = await finishInbound(
      k.ctx,
      a,
      'tok-a',
      END,
      orgId,
      mirrorOf(orgId, 'in_stale', 'paid'),
      clock().now(),
    );
    expect(out).toBeNull();
    expect(await refStatus('in_stale')).toEqual({ remote_status: 'open', status_rank: 10 });
    expect((await stateOf(id))?.state).toBe('applying');
  });

  it('two events at the same rank give one applied and one conflict', async () => {
    const orgId = await k.org();
    await seedInvoice(orgId, 'in_tie');
    const paid = event('invoice.paid', 'in_tie');
    const voided = event('invoice.voided', 'in_tie');
    await deliver([paid, voided]);
    const [pid, vid] = [await idOf(paid.remoteEventId), await idOf(voided.remoteEventId)];
    const [p, v] = [await claimed(pid, 'tok-p'), await claimed(vid, 'tok-v')];
    // Both decided "applied" from the same rank-10 read; the second one's mirror write finds the rank taken.
    const first1 = await finishInbound(
      k.ctx,
      p,
      'tok-p',
      END,
      orgId,
      mirrorOf(orgId, 'in_tie', 'paid'),
      clock().now(),
    );
    const second = await finishInbound(
      k.ctx,
      v,
      'tok-v',
      END,
      orgId,
      mirrorOf(orgId, 'in_tie', 'void'),
      clock().now(),
    );
    expect([first1, second]).toEqual(['applied', 'conflict']);
    expect(await refStatus('in_tie')).toEqual({ remote_status: 'paid', status_rank: 30 });
    expect((await stateOf(vid))?.outcome_code).toBe('BILLING_INBOUND_CONFLICT');
  });

  it('the same status at the same rank ends stale, not applied', async () => {
    const orgId = await k.org();
    await seedInvoice(orgId, 'in_twin');
    const a = event('invoice.paid', 'in_twin');
    const b = event('invoice.paid', 'in_twin');
    await deliver([a, b]);
    const [ra, rb] = [
      await claimed(await idOf(a.remoteEventId), 'ta'),
      await claimed(await idOf(b.remoteEventId), 'tb'),
    ];
    const m = mirrorOf(orgId, 'in_twin', 'paid');
    expect(await finishInbound(k.ctx, ra, 'ta', END, orgId, m, clock().now())).toBe('applied');
    expect(
      await finishInbound(k.ctx, rb, 'tb', END, orgId, { ...m, at: m.at + 1 }, clock().now()),
    ).toBe('stale');
  });
});

describe('killInbound', () => {
  it('leaves a row whose lease is still live, and ends one whose lease expired', async () => {
    const ev = event('invoice.paid', 'in_kill');
    await deliver([ev]);
    const id = await idOf(ev.remoteEventId);
    const row = await claimed(id, 'tok-k');
    const live = { ...row, lease_token: 'tok-k' };
    expect(await killInbound(k.ctx, live, clock().now())).toBe(false);
    expect((await stateOf(id))?.state).toBe('applying');
    clock().advance(INBOUND_LEASE_MS + 1);
    expect(await killInbound(k.ctx, live, clock().now())).toBe(true);
    expect((await stateOf(id))?.state).toBe('dead');
  });
});

describe('ingest', () => {
  it('lands the other events of a delivery that repeats a remote_event_id', async () => {
    const a = event('invoice.voided', 'in_i1');
    const b = event('invoice.voided', 'in_i2');
    await deliver([a, { ...a }, b]);
    const rows = await all(
      db(),
      'SELECT id FROM billing_inbound_events WHERE remote_event_id IN (?, ?)',
      [a.remoteEventId, b.remoteEventId],
    );
    expect(rows).toHaveLength(2);
  });

  it('answers two concurrent identical deliveries and stores one row', async () => {
    const a = event('invoice.voided', 'in_c1');
    await Promise.all([deliver([a]), deliver([a])]);
    const rows = await all(
      db(),
      'SELECT id FROM billing_inbound_events WHERE remote_event_id = ?',
      [a.remoteEventId],
    );
    expect(rows).toHaveLength(1);
  });
});
