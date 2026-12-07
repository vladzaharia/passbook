export type Outcome =
  | 'changed'
  | 'unchanged'
  | 'created'
  | 'missing'
  | 'unlinked'
  | 'invalid'
  /** New issuance awaits an approved release or the captured release changed. */
  | 'release_blocked'
  /** Lost a publish race; the pass is untouched and stays due. */
  | 'deferred'
  /** The connection changed mid-step; nothing was written. */
  | 'fenced';

export interface Totals {
  seen: number;
  changed: number;
  created: number;
  missing: number;
  errors: number;
  /** Passes a record or a missing policy voided; set once there is one. */
  voided?: number;
}

export const emptyTotals = (): Totals => ({
  seen: 0,
  changed: 0,
  created: 0,
  missing: 0,
  errors: 0,
});

export function addOutcome(t: Totals, outcome: Outcome, voided = false): void {
  t.seen += 1;
  if (voided) t.voided = (t.voided ?? 0) + 1;
  if (outcome === 'changed') t.changed += 1;
  else if (outcome === 'created') t.created += 1;
  else if (outcome === 'missing') t.missing += 1;
  else if (outcome === 'invalid') t.errors += 1;
}
