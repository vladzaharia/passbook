/**
 * `minor` × num / den in integer cents, rounded half-up on the magnitude so a credit mirrors its charge.
 * One rounding per line: callers fold every factor into num and den.
 */
export const prorate = (minor: number, num: number, den: number): number => {
  if (![minor, num, den].every(Number.isSafeInteger) || den <= 0 || num < 0) {
    throw new RangeError('prorate takes integers, num >= 0 and den > 0');
  }
  const q = Math.floor((2 * Math.abs(minor) * num + den) / (2 * den));
  return minor < 0 && q > 0 ? -q : q;
};

/** A list fee after a discount of `pct` percent, for `num` of `den` days, rounded once. */
export const feeMinor = (listMinor: number, pct: number, num = 1, den = 1): number =>
  prorate(listMinor * (100 - pct), num, 100 * den);

export const sumMinor = (lines: readonly { amountMinor: number }[]): number =>
  lines.reduce((n, l) => n + l.amountMinor, 0);
