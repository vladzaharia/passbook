import type { ScanInput } from '../../../shared/contracts/index.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import { policyActor } from './dto.ts';
import type { ScanActor } from './guard.ts';
import { scanPolicy } from './rules.ts';

/**
 * A pass the client names skips the code search, so it answers to the lookup rule. Call this where a
 * request arrives, never inside `act()`: the server picks passes itself (bundle members, overrides).
 * A tag read pins its pass against the tag's own candidates and is exempt; so is a terminal (and its
 * API key), which names passes by id by design.
 */
export function assertPickAllowed(actor: ScanActor, input: ScanInput): void {
  if ('tag' in input || !('passId' in input) || actor.terminal) return;
  if (!scanPolicy(policyActor(actor), { kind: 'search' }).allow)
    throw new ForbiddenError('Lookup is disabled for this scanner.', 'SCAN_LOOKUP_DISABLED');
}
