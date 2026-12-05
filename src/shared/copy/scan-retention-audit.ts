/** The alert to platform admins when the daily scan retention audit finds a problem. Counts only. */
export const SCAN_RETENTION_AUDIT_COPY = {
  subject: 'Scan retention audit failed',
  body: (c: { gaps: number; mismatched: number; forged: number; hidden: number }) =>
    `The scan retention audit found ${c.gaps} missing seals, ${c.mismatched} seal or proof mismatches, ${c.forged} proofs that fail their signature and ${c.hidden} unexplained hidden proofs. Door counts may be wrong. Check the worker logs for SCAN_RETENTION_TAMPER.`,
  staleSubject: 'Scan retention audit has not finished',
  staleBody:
    'No scan retention audit has finished in two days. Door counts are unchecked. Check the worker logs for SCAN_RETENTION_STALE and the scan.retention_audit job.',
  keySubject: 'Scan retention audit cannot run',
  keyBody:
    'The scan retention audit has no MAC key, so door counts are unchecked. Configure the KEK secrets and check the worker logs for SCAN_RETENTION_KEY_MISSING.',
  triggersSubject: 'Scan retention schema changed',
  triggersBody: (d: { missing: string[]; extra: string[]; altered: string[] }) =>
    `The scan retention tables have ${d.missing.length} missing, ${d.extra.length} extra and ${d.altered.length} altered tables, indexes or triggers. Door counts may be wrong. Check the worker logs for SCAN_RETENTION_TRIGGERS.`,
  anchorSubject: 'Scan retention checkpoints rolled back',
  anchorBody: (reason: string) =>
    `The scan retention audit's newest checkpoint does not match the head kept outside the database (${reason}). Checkpoints were deleted or the database was restored. Door counts may be wrong. Check the worker logs for SCAN_RETENTION_ANCHOR.`,
  baseLostSubject: 'Scan retention audit lost its checkpoint',
  baseLostBody:
    'A scan retention audit run found no signed checkpoint when it finished, though it started from one. Checkpoints were deleted or flooded. Door counts may be wrong. Check the worker logs for SCAN_RETENTION_BASE_LOST.',
} as const;
