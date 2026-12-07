import { type SqlValue, stmt } from '../../platform/db.ts';
import type { ScanActor } from './guard.ts';

export type CandidateMatchInput =
  | { passId: string }
  | {
      /** The `passes.scan_code` column value of the code (its digest). */
      scanCodeDigest: string | null;
      barcodeHash: string;
      lookupHash: string;
      serial: string | null;
      /** Keyed refs of a print code, one per live key version, when the input is shaped like one. */
      printRefs?: readonly string[];
      /** Keyed refs of a typed QuadCode, one per live key version. */
      quadRefs?: readonly string[];
      /** The read's time: a quad row past its `expires_at` does not match. */
      quadNow?: number;
    };

/** Match the same credential alternatives used by candidate reads, over a `passes` row aliased `p`. */
export function candidateMatchPredicate(input: CandidateMatchInput): {
  sql: string;
  params: SqlValue[];
} {
  const matches: string[] = [];
  const params: SqlValue[] = [];
  if ('passId' in input) {
    matches.push('p.id=?');
    params.push(input.passId);
  } else {
    if (input.scanCodeDigest) {
      matches.push('p.scan_code=?');
      params.push(input.scanCodeDigest);
    }
    matches.push('p.barcode_hash=?', 'p.lookup_hash=?');
    params.push(input.barcodeHash, input.lookupHash);
    if (input.serial !== null) {
      matches.push('p.serial=?');
      params.push(input.serial);
    }
    if (input.printRefs?.length) {
      matches.push(
        `p.id IN (SELECT pass_id FROM pass_prints WHERE print_code_hash IN (${input.printRefs.map(() => '?').join(',')}))`,
      );
      params.push(...input.printRefs);
    }
    if (input.quadRefs?.length) {
      matches.push(
        `p.id IN (SELECT pass_id FROM pass_quad_codes WHERE org_id=p.org_id AND mode=p.mode AND retired_at IS NULL${input.quadNow === undefined ? '' : ' AND (expires_at IS NULL OR expires_at > ?)'} AND quad_ref IN (${input.quadRefs.map(() => '?').join(',')}) AND NOT (source = 'pass' AND (EXISTS (SELECT 1 FROM pass_rolling r WHERE r.pass_id = pass_quad_codes.pass_id) OR EXISTS (SELECT 1 FROM pass_quad_codes gq WHERE gq.pass_id = pass_quad_codes.pass_id AND gq.source = 'guest'))))`,
      );
      if (input.quadNow !== undefined) params.push(input.quadNow);
      params.push(...input.quadRefs);
    }
  }
  return { sql: matches.join(' OR '), params };
}

/** Conservative same-mode scan counts for the candidate alternatives. */
export function candidateCapacityStmt(
  db: D1Database,
  actor: Pick<ScanActor, 'orgId' | 'mode'>,
  input: CandidateMatchInput | null,
): D1PreparedStatement | null {
  if (!input) return null;
  const matches = candidateMatchPredicate(input);
  return stmt(
    db,
    `SELECT p.id, COUNT(s.id) AS n
    FROM passes p LEFT JOIN scans s ON s.org_id=p.org_id AND s.mode=p.mode AND s.pass_id=p.id
    WHERE p.org_id=? AND p.mode=? AND (${matches.sql}) GROUP BY p.id`,
    [actor.orgId, actor.mode, ...matches.params],
  );
}
