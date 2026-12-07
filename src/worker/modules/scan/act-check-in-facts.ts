import type { ScanReason } from '../../../shared/contracts/scan.ts';
import { type GrantCond, not } from '../../platform/authority-cond.ts';
import { scanCodeDigest } from '../passes/scan-code-at-rest.ts';
import type { HeldVariant } from './act-check-in-statements.ts';
import type { AdmissionPlan } from './admission-types.ts';
import { barcodeHashOfCode, cleanCode, codeKeyOf, lookupHashOf } from './codes.ts';
import type * as gates from './repo-gates.ts';
import type { Candidate } from './repo-lookup.ts';
import type { ScanPresenceSnapshot } from './repo-scan-effect.ts';
import type { Found } from './resolve.ts';
import type { ScanCredentialColumn } from './scan-pass-checks.ts';
import { admissionConds, allOf, overrideOpen } from './scan-write-statements.ts';

/** Why a scan that lost the gate is a heads-up, by the rule that decided it. */
export const lostReason = (rule: gates.GateRule): ScanReason =>
  rule.rule === 'once' ? 'already_done' : rule.rule === 'cooldown' ? 'cooldown' : 'in_progress';

/**
 * What let this scan in, repeated at commit, and the heads-up it gets when another scan took it
 * first: the reason a fresh evaluation would give (inside already, gone already, or used up).
 */
export function commitConditions(
  passId: string,
  plan: AdmissionPlan | undefined,
  presenceBefore: ScanPresenceSnapshot | null,
  overrideOf: string | null,
): {
  conds: GrantCond[];
  reason: ScanReason;
  source: 'gate' | 'entry';
} {
  const conds = [
    ...(plan ? admissionConds(passId, plan, presenceBefore) : []),
    ...(overrideOf ? [overrideOpen(overrideOf)] : []),
  ];
  const entering = plan?.state.direction === 'in';
  const reason: ScanReason = plan?.tracked
    ? entering
      ? 'still_inside'
      : 'not_inside'
    : (plan?.limited && entering) || overrideOf
      ? 'already_done'
      : 'in_progress';
  // A tracked or limited admission is an entry rule; an override alone is a gate.
  const source = plan?.tracked || plan?.limited ? 'entry' : 'gate';
  return { conds, reason, source };
}

/**
 * The one credential column the scanned code matched (F3 rev 2), in resolve's lookup order: scan
 * code, barcode hash, lookup hash, each against the value read with the candidate. A serial match
 * names no credential column.
 */
export async function credentialFacts(
  pass: Found['pass'],
  candidate: Pick<Candidate, 'lookupHash'> | null,
  code: string,
): Promise<Partial<Record<ScanCredentialColumn, string>>> {
  const clean = cleanCode(code);
  const key = codeKeyOf(clean);
  if (key) {
    const column = await scanCodeDigest(key);
    if (pass.scanCodeDigest === column) return { scan_code: column };
  }
  const barcode = await barcodeHashOfCode(clean);
  if (pass.barcodeHash === barcode) return { barcode_hash: barcode };
  const lookup = await lookupHashOf(clean);
  if (candidate?.lookupHash === lookup) return { lookup_hash: lookup };
  return {};
}

/** Each way a scan that did not get in closes, the first that applies (step 15's order). */
export function heldReasons(
  admitted: ReturnType<typeof commitConditions>,
  capacity: GrantCond | null,
  holds: { source: 'gate' | 'entry'; reason: ScanReason; outcome?: 'refused'; holds: GrantCond }[],
  capSource: 'gate' | 'entry',
): Omit<HeldVariant, 'variant'>[] {
  const { conds, source, reason } = admitted;
  return [
    ...(conds.length ? [{ source, reason, when: [not(allOf(conds))], admit: true }] : []),
    ...(capacity
      ? [{ source: capSource, reason: 'capacity_full' as const, when: [not(capacity)] }]
      : []),
    ...holds.map(({ holds: hold, ...h }) => ({ ...h, when: [not(hold)] })),
  ];
}
