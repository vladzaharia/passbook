import type { BillingInboundEvent } from '../../../shared/contracts/billing-provider.ts';
import { withProviderDefinitions } from '../../billing/registry.testing.ts';
import { type TestProviderScript, testProvider } from '../../billing/test-provider.testing.ts';
import { all, first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { receiveBillingWebhook } from './inbound.ts';
import { applyInboundEvent } from './jobs-inbound.ts';
import { dbOf, type Issued, issued } from './statement-collect-test-fixtures.ts';
import { type Kit, kit } from './statement-test-fixtures.ts';

export const TP = 'tp';

export interface EffectsKit {
  k: Kit;
  restore: () => void;
  ctx: ReturnType<typeof jobCtxOf>;
}

/** The statement kit with the scriptable test provider registered as `tp`. */
export async function effectsKit(): Promise<EffectsKit> {
  const k = await kit();
  const script: TestProviderScript = { calls: [] };
  return {
    k,
    restore: withProviderDefinitions([testProvider(TP, script)]),
    ctx: jobCtxOf(k.rk.kit),
  };
}

export interface TpStatement extends Issued {
  invoice: string;
  customer: string;
}

/** An issued statement whose org collects through `tp`, with the refs the outbox would have left (invoice rank 5). */
export async function tpIssued(e: EffectsKit): Promise<TpStatement> {
  const s = await issued(e.k, false);
  const db = dbOf(e.k);
  await run(db, 'UPDATE billing_accounts SET provider = ? WHERE org_id = ?', [TP, s.orgId]);
  const at = e.k.rk.kit.clock.now();
  const customer = `cus_${s.orgId}`;
  const invoice = `in_${s.sid}`;
  await run(
    db,
    `INSERT INTO billing_provider_refs (id, org_id, provider, entity, local_id, remote_id, remote_status, status_rank, synced_revision, created_at, updated_at)
     VALUES (?, ?, ?, 'customer', ?, ?, 'active', 0, 0, ?, ?), (?, ?, ?, 'invoice', ?, ?, 'open', 5, 2, ?, ?)`,
    [
      `c-${s.sid}`,
      s.orgId,
      TP,
      s.orgId,
      customer,
      at,
      at,
      `i-${s.sid}`,
      s.orgId,
      TP,
      s.sid,
      invoice,
      at,
      at,
    ],
  );
  return { ...s, invoice, customer };
}

let seq = 0;
type Rest<T extends BillingInboundEvent['type']> = Omit<
  Extract<BillingInboundEvent, { type: T }>,
  'type' | 'remoteEventId' | 'occurredAt' | 'remoteCustomerId'
>;

/** A normalized event of the statement's customer; `over` sets the type's own fields. */
export function tpEvent<T extends BillingInboundEvent['type']>(
  e: EffectsKit,
  s: TpStatement,
  type: T,
  over: Rest<T>,
  common: Partial<{ remoteEventId: string; occurredAt: number }> = {},
): BillingInboundEvent {
  return {
    type,
    remoteEventId: `tpev-${++seq}`,
    occurredAt: e.k.rk.kit.clock.now(),
    remoteCustomerId: s.customer,
    ...common,
    ...over,
  } as BillingInboundEvent;
}

export async function deliver(e: EffectsKit, event: BillingInboundEvent): Promise<string> {
  const body = new TextEncoder().encode(JSON.stringify({ id: `d-${++seq}`, events: [event] }));
  await receiveBillingWebhook(e.ctx, TP, new Headers({ 'x-test-signature': 'ok' }), body);
  const row = await first<{ id: string }>(
    dbOf(e.k),
    'SELECT id FROM billing_inbound_events WHERE provider = ? AND remote_event_id = ?',
    [TP, event.remoteEventId],
  );
  return row?.id as string;
}

export const eventRow = (e: EffectsKit, id: string) =>
  first<{ state: string; outcome_code: string | null }>(
    dbOf(e.k),
    'SELECT state, outcome_code FROM billing_inbound_events WHERE id = ?',
    [id],
  );

/** Delivers one event, applies it, and returns the stored id with where it ended. */
export async function land(e: EffectsKit, event: BillingInboundEvent) {
  const id = await deliver(e, event);
  await applyInboundEvent(e.ctx, id);
  return { id, ...(await eventRow(e, id)) };
}

export const paymentsOf = (e: EffectsKit, sid: string) =>
  all<{ kind: string; amount_minor: number; remote_id: string | null; inbound_event_id: string }>(
    dbOf(e.k),
    'SELECT kind, amount_minor, remote_id, inbound_event_id FROM billing_payments WHERE statement_id = ? ORDER BY rowid',
    [sid],
  );

export const statementOf = (e: EffectsKit, sid: string) =>
  first<{ status: string; revision: number }>(
    dbOf(e.k),
    'SELECT status, revision FROM billing_statements WHERE id = ?',
    [sid],
  );
