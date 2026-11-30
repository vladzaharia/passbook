import type { PlanId } from '../../catalog/types.ts';
import { feeMinor } from './money.ts';
import type { RateInput, RateLine } from './types.ts';

/** Event passes: the fee is a one-off in advance with the discount class; extra attendees in arrears, never discounted. */
export const eventPassLines = (input: RateInput, plan: PlanId, pct: number): RateLine[] => {
  const ep = input.catalog.eventPass;
  const buys = input.eventPasses ?? [];
  if (buys.length && !ep.plans.includes(plan)) throw new RangeError(`no event pass on ${plan}`);
  return buys.flatMap((b): RateLine[] => {
    const s = ep.sizes.find((x) => x.id === b.size);
    if (!s) throw new RangeError(`event pass size ${b.size}`);
    if (!Number.isSafeInteger(b.attendees) || b.attendees < 0) throw new RangeError('attendees');
    const fee: RateLine = {
      kind: 'event_pass',
      amountMinor: feeMinor(s.priceMinor, ep.discountable ? pct : 0),
      timing: 'advance',
      size: s.id,
    };
    const over = b.attendees - s.attendees;
    if (over <= 0) return [fee];
    if (s.extraPer100Minor === null) throw new RangeError(`attendees past ${s.id} are quoted`);
    const blocks = Math.ceil(over / 100);
    return [
      fee,
      {
        kind: 'event_pass_extra',
        amountMinor: blocks * s.extraPer100Minor,
        timing: 'arrears',
        size: s.id,
        quantity: blocks,
      },
    ];
  });
};
