import { createInputClaims, type InputClaims } from '../input/claim.ts';
import type { ClockPort } from '../machine/ports.ts';

/**
 * One InputClaims for the boot sign-in and the runtime after it, so the quiet window that swallows a
 * badge still held after sign-in carries over to the door. The boot owns it and disposes it.
 */
export interface ClaimsSlot {
  claims: InputClaims | null;
}

/** The slot's claims (made on first use), or claims of its own without a slot. `end` on unmount. */
export function claimsOf(
  slot: ClaimsSlot | undefined,
  clock: Pick<ClockPort, 'setTimeout' | 'clearTimeout'>,
  id: () => string,
): { claims: InputClaims; end: () => void } {
  const make = () => createInputClaims({ origins: [location.origin], clock, ids: { id } });
  if (!slot) {
    const own = make();
    return { claims: own, end: () => own.dispose() };
  }
  slot.claims ??= make();
  const claims = slot.claims;
  // `reset` keeps the quiet window for whoever mounts next.
  return { claims, end: () => claims.reset() };
}
