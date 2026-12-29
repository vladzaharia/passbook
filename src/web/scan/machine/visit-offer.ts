import { ReceiptLocatorSchema } from '../../../shared/contracts/profile-receipt.ts';
import { type MachineState, type Out, out, same } from './internal.ts';
import type { ScanOutcome } from './types.ts';

export const OFFER_HOLD = 4000;
export const VISIT_LIMIT = 15_000;

export function hasVisitOffer(o: ScanOutcome): boolean {
  return (
    !!o.scanId &&
    o.kind === 'ok' &&
    !o.local &&
    !o.replay &&
    o.at !== null &&
    o.action?.kind === 'check_in' &&
    o.checkIn?.direction !== 'out' &&
    o.occupancy?.direction !== 'out' &&
    !o.group &&
    !o.value &&
    (o.optionalView === true ||
      (o.receiptOffer === true && ReceiptLocatorSchema.safeParse(o.receiptLocator).success))
  );
}

// Only a deliberate tap can hold the current result. The next read can still replace it.
export function openVisitOffer(s: MachineState, scanId: string, now: number): Out {
  const l = s.loop;
  if (
    l.s !== 'verdict' ||
    l.outcome.scanId !== scanId ||
    !hasVisitOffer(l.outcome) ||
    !s.online ||
    s.block ||
    s.overlay ||
    s.undo ||
    s.pipe ||
    l.next ||
    s.card?.id !== scanId ||
    s.card.phase === 'tucking'
  )
    return same(s);
  const end = l.closeAt ?? l.settleAt;
  const until = Math.min(l.since, l.outcome.at ?? l.since) + VISIT_LIMIT;
  if (end === null || now >= end || until <= end) return same(s);
  return out({
    ...s,
    loop: { ...l, ...(l.settleAt === null ? { closeAt: until } : { settleAt: until }) },
  });
}
