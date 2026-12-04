/** The alert to platform admins when the daily scan retention audit finds a problem. Counts only. */
export const SCAN_RETENTION_AUDIT_COPY = {
  subject: 'Scan retention audit failed',
  body: (c: { gaps: number; mismatched: number; forged: number; hidden: number }) =>
    `The scan retention audit found ${c.gaps} missing seals, ${c.mismatched} seal or proof mismatches, ${c.forged} proofs that fail their signature and ${c.hidden} unexplained hidden proofs. Door counts may be wrong. Check the audit log for SCAN_RETENTION_TAMPER.`,
} as const;
