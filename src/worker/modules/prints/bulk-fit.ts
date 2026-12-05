import type { BulkPrintFit } from '../../../shared/contracts/prints.ts';

/** Passes a part names; the counts still cover every ticket. */
const LISTED = 20;

interface Fitted {
  passId: string;
  fit?: readonly { event: string }[] | undefined;
}

/** What fitting did across a part's tickets: counts of lost (dropped, ellipsized, not drawn), moved and omitted (region left out at the size) blocks, and the passes that lost one. */
export function fitSummary(tickets: readonly Fitted[]): BulkPrintFit | undefined {
  const out: BulkPrintFit = { dropped: 0, ellipsized: 0, overflow: 0, moved: 0, passes: [] };
  let omitted = 0;
  for (const { passId, fit } of tickets) {
    let lost = false;
    for (const { event } of fit ?? []) {
      if (event === 'dropped') out.dropped++;
      else if (event === 'ellipsized') out.ellipsized++;
      else if (event === 'overflow') out.overflow++;
      else if (event === 'moved') out.moved++;
      else if (event === 'omitted') omitted++;
      else continue;
      lost ||= event !== 'moved';
    }
    if (lost && out.passes.length < LISTED) out.passes.push(passId);
  }
  if (omitted) out.omitted = omitted;
  return omitted || out.dropped || out.ellipsized || out.overflow || out.moved ? out : undefined;
}
