import { isVerifiedInbound, type VerifiedInbound } from '../billing/inbound-token.ts';
import { jobGrant } from '../platform/authority.ts';
import type { Grant } from '../platform/authority-grant.ts';
import { BILLING_INBOUND_INGEST_PURPOSE } from '../platform/authority-restricted/billing-provider.ts';
import { createJobContext, type ServiceContext } from '../platform/service-context.ts';

const BILLING_INGRESS_PURPOSES = [BILLING_INBOUND_INGEST_PURPOSE] as const;

/**
 * The `platform` grant of a verified provider webhook: fixed purpose, writing only the inbound event table.
 * The job context never leaves this function; it is minted only for a token `mintVerifiedInbound` made.
 */
export function billingIngressGrant(ctx: ServiceContext, token: VerifiedInbound): Grant {
  if (!isVerifiedInbound(token)) throw new Error('A verified billing webhook is required.');
  const job: ServiceContext = {
    ...createJobContext(ctx.env, 'billing-inbound', {
      clock: ctx.clock,
      log: ctx.log,
      allowedPurposes: BILLING_INGRESS_PURPOSES,
    }),
    ids: ctx.ids,
    requestId: ctx.requestId,
    waitUntil: ctx.waitUntil,
  };
  return jobGrant(job, {
    job: 'billing-inbound',
    purpose: BILLING_INBOUND_INGEST_PURPOSE,
    tables: ['billing_inbound_events'],
  });
}
