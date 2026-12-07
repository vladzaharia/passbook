import type { SqlValue } from '../../platform/db.ts';
import type { ScanActor } from './guard.ts';
import { type CandidateMatchInput, candidateMatchPredicate } from './repo-resolve-candidates.ts';

/** The pass id a read is keyed on: a bound id, or the pass a speculative CTE picked. */
export interface PassRef {
  sql: string;
  params: SqlValue[];
}

export const boundPassRef = (passId: string): PassRef => ({ sql: '?', params: [passId] });

/** A pass chosen by the credential in SQL, before the candidate reads of the same batch are known. */
export interface SpecPass {
  /** `spec_pass(id) AS (...)`: one CTE definition, to be placed first after `WITH`. */
  cte: string;
  params: SqlValue[];
  ref: PassRef;
}

/**
 * The pass the claim batch's candidate reads would find, picked in SQL: the credential alternatives of
 * `candidateMatchPredicate` in the actor's organization and mode, best match first (the order in which
 * `planCandidateReads` consults its reads). Only a hint: the caller compares the id with the pass it
 * resolved and treats any difference, or no row, as a miss.
 */
export function specPass(
  actor: Pick<ScanActor, 'orgId' | 'mode'>,
  input: CandidateMatchInput,
): SpecPass {
  const matches = candidateMatchPredicate(input);
  const order =
    'passId' in input
      ? { sql: 'p.id', params: [] as SqlValue[] }
      : {
          sql: `CASE WHEN p.scan_code=? THEN 0 WHEN p.barcode_hash=? THEN 1
            WHEN p.lookup_hash=? THEN 2 WHEN p.serial=? THEN 3 ELSE 4 END, p.id`,
          params: [input.scanCodeDigest, input.barcodeHash, input.lookupHash, input.serial],
        };
  return {
    cte: `spec_pass(id) AS (SELECT p.id FROM passes p
      WHERE p.org_id=? AND p.mode=? AND (${matches.sql}) ORDER BY ${order.sql} LIMIT 1)`,
    params: [actor.orgId, actor.mode, ...matches.params, ...order.params],
    ref: { sql: '(SELECT id FROM spec_pass)', params: [] },
  };
}

/** `WITH` this speculative pass (when any) and the statement's own CTE definitions; empty when neither. */
export const withSpec = (spec: SpecPass | null, ctes?: string): string => {
  const parts = [spec?.cte, ctes].filter(Boolean);
  return parts.length ? `WITH ${parts.join(', ')}` : '';
};
export const specParams = (spec: SpecPass | null): SqlValue[] => spec?.params ?? [];
