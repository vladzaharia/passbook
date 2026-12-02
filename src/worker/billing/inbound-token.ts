import type { BillingInboundEvent } from '../../shared/contracts/billing-provider.ts';

declare const verified: unique symbol;
/** A webhook whose signature a provider verified. Only `mintVerifiedInbound` makes one. */
export interface VerifiedInbound {
  readonly [verified]: true;
  readonly provider: string;
  readonly remoteEventId: string;
  readonly payload: unknown;
}

const minted = new WeakSet<object>();

/** Called by `billing/inbound.ts` after `provider.verifyWebhook` resolves, and nothing else (import allowlist). */
export function mintVerifiedInbound(input: {
  provider: string;
  remoteEventId: string;
  payload: unknown;
}): VerifiedInbound {
  const token = Object.freeze({ ...input });
  minted.add(token);
  return token as unknown as VerifiedInbound;
}

export function isVerifiedInbound(value: unknown): value is VerifiedInbound {
  return typeof value === 'object' && value !== null && minted.has(value);
}

export type { BillingInboundEvent };
