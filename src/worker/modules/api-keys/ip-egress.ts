import { ipListHasSharedEgress } from '../../platform/ip-allow.ts';
import { invalid } from './scope-modes.ts';

/** Refuses an allowlist that includes shared Cloudflare egress. */
export function assertNoSharedEgress(ipAllow: string[]): void {
  if (ipListHasSharedEgress(ipAllow))
    throw invalid(
      'That range is shared Cloudflare egress, which other tenants also use. Send requests through a proxy with a fixed address and allow that.',
      'API_KEY_IP_INVALID',
      'ipAllow',
    );
}
