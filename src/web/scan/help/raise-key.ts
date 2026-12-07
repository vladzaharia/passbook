/** A 4xx other than a timeout or a throttle is an answer: the same raise would be refused again. */
const refusedForGood = (error: unknown) => {
  const status = (error as { status?: number } | null)?.status;
  return status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 429;
};

/**
 * The idempotency key of a raise not yet answered for good. A retry after a lost response carries
 * the same key, so the server never holds two; a new note is a new raise and gets a new key.
 */
export function createRaiseKey(newKey: () => string) {
  let held: { key: string; note: string | null } | null = null;
  return {
    forNote(note: string | null): string {
      if (held?.note !== note) held = { key: newKey(), note };
      return held.key;
    },
    done: () => {
      held = null;
    },
    failed(error: unknown) {
      if (refusedForGood(error)) held = null;
    },
  };
}
