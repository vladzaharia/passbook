/** One timeout at the soonest expiry, so a lapse shows without waiting for the next change. */
export function createExpiryTimer(now: () => number, onExpire: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const clear = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  return {
    clear,
    /** Replaces the pending timeout with one at the soonest of `expiries` still ahead. */
    arm(expiries: Iterable<number>) {
      clear();
      let next = Number.POSITIVE_INFINITY;
      for (const at of expiries) if (at > now() && at < next) next = at;
      if (next === Number.POSITIVE_INFINITY) return;
      timer = setTimeout(
        () => {
          timer = undefined;
          onExpire();
        },
        Math.min(next - now(), 2_000_000_000),
      );
    },
  };
}
