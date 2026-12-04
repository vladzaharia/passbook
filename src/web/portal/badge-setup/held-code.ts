import { takeSetupCode } from '../../lib/setup-code.ts';

/** The prefill, taken once for the page's life: StrictMode's second render finds it here, not gone. Memory only. */
let held: string | null | undefined;

export function heldCode(): string | null {
  if (held === undefined) held = takeSetupCode();
  return held;
}

/** The code is spent or the page is done with it. */
export function spendHeldCode(): void {
  held = null;
}

/** Tests only: the next page takes a fresh code. */
export function resetHeldCode(): void {
  held = undefined;
}
