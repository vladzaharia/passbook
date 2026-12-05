/** Why a pass was skipped by a bulk unvoid, as one sentence about the skipped passes. */
export const UNVOID_SKIPPED: Record<string, string> = {
  NOT_VOIDED: 'Some were already active.',
  PASS_REMOVED: 'Some were removed from Wallet and cannot be unvoided.',
  MODE_MISMATCH: 'Some belong to the other mode.',
  PASS_CHANGED: 'Some changed while unvoiding. Select them again.',
  VOID_REASON_CHANGED: 'Some were voided for another reason since the list loaded.',
};

/** Refusals of the whole request: nothing ran. */
export const UNVOID_REFUSED: Record<string, string> = {
  VOIDED_BY_NEEDS_CONNECTION:
    'Voided by needs a connection. Filter by one connection and try again.',
};

/** The done and skipped counts, then one sentence per distinct skip code. */
export function unvoidSummary(done: number, skipped: readonly { code: string }[]): string {
  const head = `${done} ${done === 1 ? 'pass' : 'passes'} unvoided`;
  if (skipped.length === 0) return head;
  const codes = [...new Set(skipped.map((s) => s.code))];
  const why = codes.map((c) => UNVOID_SKIPPED[c]).filter(Boolean);
  return `${head}, ${skipped.length} skipped. ${why.join(' ')}`.trim();
}
