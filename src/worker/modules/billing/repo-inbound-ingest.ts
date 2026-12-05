import type { BillingInboundEvent } from '../../../shared/contracts/billing-provider.ts';
import type { VerifiedInbound } from '../../billing/inbound-token.ts';
import { billingIngressGrant } from '../../jobs/billing-ingress.ts';
import { tenantSql } from '../../platform/authority-cond.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

const objectIdOf = (e: BillingInboundEvent): string | null =>
  'remoteInvoiceId' in e ? e.remoteInvoiceId : 'remotePaymentId' in e ? e.remotePaymentId : null;

/** Stores the normalized events of one verified delivery; returns the ids of the rows that are new. */
export async function ingestEvents(
  ctx: ServiceContext,
  verified: VerifiedInbound,
  events: readonly BillingInboundEvent[],
  now: number,
): Promise<string[]> {
  const unique = [...new Map(events.map((e) => [e.remoteEventId, e])).values()];
  if (unique.length === 0) return [];
  const g = billingIngressGrant(ctx, verified);
  for (const event of unique)
    g.insertSelect(
      'billing_inbound_events',
      [
        'id',
        'provider',
        'source',
        'remote_event_id',
        'type',
        'remote_customer_id',
        'remote_object_id',
        'occurred_at',
        'received_at',
        'event',
      ],
      [
        ctx.ids.id(),
        verified.provider,
        'webhook',
        event.remoteEventId,
        event.type,
        event.remoteCustomerId,
        objectIdOf(event),
        event.occurredAt,
        now,
        JSON.stringify(event),
      ],
      {
        // One statement checks and inserts, so a repeat or a concurrent twin is skipped, never a failed batch.
        when: [
          tenantSql(
            'NOT EXISTS (SELECT 1 FROM billing_inbound_events e WHERE e.provider = ? AND e.remote_event_id = ?)',
            [verified.provider, event.remoteEventId],
          ),
        ],
        returning: ['id'],
      },
    );
  const results = await g.commit();
  return results.flatMap(
    (r) => (r.results as { id: string }[] | undefined)?.map((x) => x.id) ?? [],
  );
}
