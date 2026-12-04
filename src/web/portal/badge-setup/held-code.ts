import { takeSetupCode } from '../../lib/setup-code.ts';

/** The prefill, taken once for the page's life: StrictMode's second render finds it here, not gone. Memory only. */
let held: string | null | undefined;
/** The badge the page was opened for when the code was taken; the code never prefills another badge. */
let heldFor: string | null = null;

export function heldCode(badgeId: string): string | null {
  if (held === undefined) {
    held = takeSetupCode();
    heldFor = new URLSearchParams(window.location.search).get('badge');
  }
  return heldFor === badgeId ? held : null;
}

/** The code is spent, or the person left the page. */
export function spendHeldCode(): void {
  held = null;
  heldFor = null;
}

/** Tests only: the next page takes a fresh code. */
export function resetHeldCode(): void {
  held = undefined;
  heldFor = null;
}
