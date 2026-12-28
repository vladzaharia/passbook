interface ReviewOutcome {
  kind: string;
  reason: string | null;
  card: { mode: string } | null;
  scanId: string | null;
  flags: readonly string[];
  overridable: boolean;
  replay: boolean;
  choose?: unknown;
  tickets?: unknown;
  tag?: { assurance: string } | null | undefined;
}

/** The only outstanding check a party review can satisfy is a staff check of the original tag. */
export function canOfferParty(o: ReviewOutcome): boolean {
  if (o.replay || o.scanId || o.choose || o.tickets || o.card?.mode !== 'test') return false;
  return (
    o.kind === 'ready' ||
    (o.kind === 'heads_up' &&
      o.reason === 'check_required' &&
      !o.overridable &&
      o.flags.length === 1 &&
      (o.tag?.assurance === 'basic' || o.tag?.assurance === 'secure'))
  );
}
