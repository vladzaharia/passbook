import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ProviderConflict, ProviderRejected, ProviderUnavailable } from '../../billing/errors.ts';
import { first } from '../../platform/db.ts';
import {
  type HooksKit,
  hooksKit,
  PROVIDER,
  seedOutbox,
  stateOf,
} from './billing-hooks-test-fixtures.ts';
import { handleBillingOutbox, sweepOutbox } from './jobs-outbox.ts';
import { claimRow, finishDone, OUTBOX_LEASE_MS } from './repo-outbox.ts';
import { nextCandidate } from './repo-outbox-load.ts';

let k: HooksKit;
beforeAll(async () => {
  k = await hooksKit();
}, 30_000);
afterEach(() => {
  k.script.calls.length = 0;
  delete k.script.syncCustomer;
  delete k.script.closeCustomer;
});

const run1 = (orgId: string) => handleBillingOutbox({ kind: 'billing.outbox', orgId }, k.ctx);
const clock = () => k.rk.kit.clock;

describe('outbox claim', () => {
  it('claims in id order per subject and leaves a later row until the earlier one is done', async () => {
    const orgId = await k.org();
    const first1 = await seedOutbox(k, { orgId, key: `a-${orgId}-1`, revision: 1 });
    await seedOutbox(k, { orgId, key: `a-${orgId}-2`, revision: 2 });
    expect((await nextCandidate(k.ctx.env.DB, orgId, clock().now()))?.id).toBe(first1);
  });

  it('orders a subject by created_at first, so a lower id created later waits', async () => {
    const orgId = await k.org();
    const lowId = await seedOutbox(k, { orgId, key: `o-${orgId}-1`, revision: 1 });
    const highId = await seedOutbox(k, { orgId, key: `o-${orgId}-2`, revision: 2 });
    await k.ctx.env.DB.prepare('UPDATE billing_outbox SET created_at = created_at + 5 WHERE id = ?')
      .bind(lowId)
      .run();
    expect((await nextCandidate(k.ctx.env.DB, orgId, clock().now()))?.id).toBe(highId);
  });

  it('gives one lease to two concurrent claims', async () => {
    const orgId = await k.org();
    await seedOutbox(k, { orgId, key: `c-${orgId}` });
    const row = await nextCandidate(k.ctx.env.DB, orgId, clock().now());
    if (!row) throw new Error('no candidate');
    const won = await Promise.all([
      claimRow(k.ctx, row, 'tok-a', clock().now()),
      claimRow(k.ctx, row, 'tok-b', clock().now()),
    ]);
    expect(won.filter(Boolean)).toHaveLength(1);
    expect((await stateOf(k, row.id)).attempts).toBe(1);
  });

  it('reclaims an expired lease, and the stale holder writes nothing', async () => {
    const orgId = await k.org();
    const id = await seedOutbox(k, { orgId, key: `e-${orgId}` });
    const row = await nextCandidate(k.ctx.env.DB, orgId, clock().now());
    if (!row) throw new Error('no candidate');
    expect(await claimRow(k.ctx, row, 'old', clock().now())).toBe(true);
    clock().advance(OUTBOX_LEASE_MS + 1);
    const again = await nextCandidate(k.ctx.env.DB, orgId, clock().now());
    expect(again?.id).toBe(id);
    if (!again) throw new Error('no candidate');
    expect(await claimRow(k.ctx, again, 'new', clock().now())).toBe(true);
    const ref = {
      id: 'ref-stale',
      entity: 'customer' as const,
      localId: orgId,
      remoteId: 'cus_stale',
      revision: 1,
      now: clock().now(),
    };
    const done = await finishDone(
      k.ctx,
      { ...row, state: 'leased' },
      'old',
      'cus_stale',
      ref,
      clock().now(),
    );
    expect(done).toBe(false);
    const stored = await stateOf(k, id);
    expect(stored.state).toBe('leased');
    expect(stored.lease_token).toBe('new');
    expect(
      await first(k.ctx.env.DB, 'SELECT id FROM billing_provider_refs WHERE org_id = ?', [orgId]),
    ).toBeNull();
  });
});

describe('outbox send', () => {
  it('sends, writes the ref and finishes done', async () => {
    const orgId = await k.org();
    const id = await seedOutbox(k, { orgId, key: `s-${orgId}`, revision: 3 });
    await run1(orgId);
    expect((await stateOf(k, id)).state).toBe('done');
    const ref = await first<{ remote_id: string; synced_revision: number }>(
      k.ctx.env.DB,
      "SELECT remote_id, synced_revision FROM billing_provider_refs WHERE org_id = ? AND entity = 'customer'",
      [orgId],
    );
    expect(ref).toEqual({ remote_id: `cus_${orgId}`, synced_revision: 3 });
    expect(k.script.calls).toEqual([`sync:s-${orgId}`]);
  });

  it('backs off 30 s doubling and ends dead after 12 attempts', async () => {
    const orgId = await k.org();
    const id = await seedOutbox(k, { orgId, key: `b-${orgId}` });
    k.script.syncCustomer = async () => {
      throw new ProviderUnavailable();
    };
    const t0 = clock().now();
    await run1(orgId);
    let row = await stateOf(k, id);
    expect([row.state, row.attempts, row.next_at - t0]).toEqual(['pending', 1, 30_000]);
    clock().advance(30_000);
    await run1(orgId);
    row = await stateOf(k, id);
    expect([row.attempts, row.next_at - clock().now()]).toEqual([2, 60_000]);
    for (let i = 0; i < 12 && row.state !== 'dead'; i++) {
      clock().advance(3_600_000);
      await run1(orgId);
      row = await stateOf(k, id);
    }
    expect([row.state, row.attempts, row.last_error_code]).toEqual([
      'dead',
      12,
      'BILLING_PROVIDER_UNAVAILABLE',
    ]);
    expect(row.next_at - clock().now()).toBeLessThanOrEqual(3_600_000);
  });

  it('ends a rejected row at once and blocks only its own subject', async () => {
    const orgId = await k.org();
    const bad = await seedOutbox(k, { orgId, key: `r1-${orgId}`, subject: 'subj-a' });
    const behind = await seedOutbox(k, {
      orgId,
      key: `r2-${orgId}`,
      subject: 'subj-a',
      op: 'customer.close',
      revision: 2,
    });
    const other = await seedOutbox(k, {
      orgId,
      key: `r3-${orgId}`,
      subject: 'subj-b',
      revision: 1,
    });
    k.script.syncCustomer = async (c) => {
      if (c.idempotencyKey === `r1-${orgId}`) throw new ProviderRejected('INVALID');
      return { remoteCustomerId: `cus_${orgId}` };
    };
    await run1(orgId);
    expect((await stateOf(k, bad)).state).toBe('dead');
    expect((await stateOf(k, bad)).last_error_code).toBe('BILLING_PROVIDER_REJECTED:INVALID');
    expect((await stateOf(k, other)).state).toBe('done');
    expect((await stateOf(k, behind)).state).toBe('pending');
  });

  it('ends a conflict at once', async () => {
    const orgId = await k.org();
    const id = await seedOutbox(k, { orgId, key: `k-${orgId}` });
    k.script.syncCustomer = async () => {
      throw new ProviderConflict();
    };
    await run1(orgId);
    expect((await stateOf(k, id)).last_error_code).toBe('BILLING_PROVIDER_CONFLICT');
  });

  it('supersedes a sync with a newer pending one and sends only the newest', async () => {
    const orgId = await k.org();
    const old = await seedOutbox(k, { orgId, key: `u1-${orgId}`, revision: 1 });
    const newer = await seedOutbox(k, { orgId, key: `u2-${orgId}`, revision: 2 });
    await run1(orgId);
    expect((await stateOf(k, old)).state).toBe('superseded');
    expect((await stateOf(k, newer)).state).toBe('done');
    expect(k.script.calls).toEqual([`sync:u2-${orgId}`]);
  });

  it('supersedes a sync older than the ref it would write', async () => {
    const orgId = await k.org();
    await seedOutbox(k, { orgId, key: `v1-${orgId}`, revision: 5 });
    await run1(orgId);
    const stale = await seedOutbox(k, { orgId, key: `v2-${orgId}`, revision: 2 });
    await run1(orgId);
    expect((await stateOf(k, stale)).state).toBe('superseded');
    expect(k.script.calls).toEqual([`sync:v1-${orgId}`]);
  });

  it('kills a row whose last lease expired on the final attempt', async () => {
    const orgId = await k.org();
    const id = await seedOutbox(k, { orgId, key: `x-${orgId}` });
    await k.ctx.env.DB.prepare(
      "UPDATE billing_outbox SET state = 'leased', attempts = 12, lease_token = 'gone', lease_until = ? WHERE id = ?",
    )
      .bind(clock().now() - 1, id)
      .run();
    await run1(orgId);
    const row = await stateOf(k, id);
    expect([row.state, row.last_error_code]).toEqual(['dead', 'BILLING_OUTBOX_EXHAUSTED']);
    expect(PROVIDER).toBe('tp');
  });
});

describe('outbox sweep', () => {
  it('sends one message for each of at most 50 due orgs', async () => {
    for (let i = 0; i < 51; i++) {
      const orgId = await k.org();
      await seedOutbox(k, { orgId, key: `sw-${orgId}` });
    }
    const sent = () =>
      k.rk.kit.queue.sent.filter((m) => (m as { kind?: string }).kind === 'billing.outbox').length;
    const before = sent();
    await sweepOutbox(k.ctx);
    expect(sent() - before).toBe(50);
  }, 60_000);
});
