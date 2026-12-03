import type { SqlValue } from '../../platform/db.ts';
import { effectiveReleaseIdSql } from './effective-release.ts';
import { RACE_PASS_FENCE } from './race-tags.ts';
import { passVisibleSql } from './repo-pass-visible.ts';
import type { SpecPass } from './repo-spec-pass.ts';

/**
 * What a pass fence compares, one expression per slot over a `passes` row aliased `p`. Two renderings
 * share the list, so the SQL fence and the compare in JS cannot drift: `boundFence` puts each expected
 * value in the WHERE clause (`expr IS ?`), `specFenceSelect` selects the expressions and
 * `specFenceHolds` compares them against the same expected values.
 */
export const FENCE_EXPRS = [
  'p.id',
  'p.org_id',
  'p.mode',
  'p.credential_generation',
  'p.lifecycle_generation',
  effectiveReleaseIdSql('p'),
  'p.release_id',
  'p.template_version',
  "(SELECT o.access_revision FROM orgs o WHERE o.id=p.org_id AND o.status='active')",
] as const;

/** Expected value per slot of `FENCE_EXPRS`; `undefined` leaves a slot out. */
export type FenceExpected = readonly (SqlValue | undefined)[];

export function fenceExpected(
  pass: {
    id: string;
    orgId: string;
    mode: string;
    credentialGeneration: number;
    lifecycleGeneration: number;
    templateVersion: string;
  },
  /** The release the evaluation used: `[id, ...]`, or null for a pass without one. */
  used: readonly [string, ...unknown[]] | null,
  orgRevision: number,
): FenceExpected {
  return [
    pass.id,
    pass.orgId,
    pass.mode,
    pass.credentialGeneration,
    pass.lifecycleGeneration,
    used === null ? null : used[0],
    // A pass without a release is pinned to its own template version.
    ...(used === null ? [null, pass.templateVersion] : [undefined, undefined]),
    orgRevision,
  ];
}

export function boundFence(expected: FenceExpected): { sql: string; params: SqlValue[] } {
  const terms: string[] = [];
  const params: SqlValue[] = [];
  FENCE_EXPRS.forEach((expr, i) => {
    const value = expected[i];
    if (value === undefined) return;
    terms.push(`${expr} IS ?`);
    params.push(value);
  });
  return { sql: terms.join(' AND '), params };
}

const specColumn = (i: number) => `f${i}`;

export type SpecFenceRow = { rules: string | null; standing: number } & {
  [column: string]: unknown;
};

/** Whether every expected slot of the row (IS semantics: null equals null) and the live standing hold. */
export function specFenceHolds(row: SpecFenceRow, expected: FenceExpected): boolean {
  return (
    row.standing === 1 &&
    FENCE_EXPRS.every((_, i) => {
      const value = expected[i];
      return value === undefined || (row[specColumn(i)] ?? null) === value;
    })
  );
}

/**
 * The standing of a pass beyond the compared slots: not deleted or quarantined, no transfer pending
 * (the generations are compared by the list). With `live` it must also be shown as active; `exit` keeps
 * a voided or ended pass for its own tap-out (OC4).
 */
export function standingSql(live: boolean, exit?: boolean): string {
  return live || exit
    ? passVisibleSql('p', {
        credential: 'p.credential_generation',
        lifecycle: 'p.lifecycle_generation',
        ...(exit ? { anyStatus: true } : {}),
      })
    : `(p.deleted_at IS NULL AND p.test_data_quarantined = 0
        AND NOT EXISTS (SELECT 1 FROM pass_credential_transfers pv_t
          WHERE pv_t.pass_id = p.id AND pv_t.state = 'pending'))`;
}

const RULES_SQL =
  '(SELECT rules FROM pass_check_in c WHERE c.org_id=p.org_id AND c.pass_id=p.id) AS rules';

export function boundFenceSql(
  expected: FenceExpected,
  live: boolean,
  exit?: boolean,
): { sql: string; params: SqlValue[] } {
  const fence = boundFence(expected);
  return {
    sql: `${RACE_PASS_FENCE} SELECT ${RULES_SQL}
     FROM passes p WHERE ${fence.sql} AND ${standingSql(live, exit)}`,
    params: fence.params,
  };
}

/** The same fence for the pass a speculative CTE picked: the expressions as columns, compared in JS. */
export function specFenceSql(spec: SpecPass): { sql: string; params: SqlValue[] } {
  return {
    sql: `${RACE_PASS_FENCE} WITH ${spec.cte} SELECT ${RULES_SQL}, ${standingSql(true)} AS standing,
     ${FENCE_EXPRS.map((expr, i) => `${expr} AS ${specColumn(i)}`).join(', ')}
     FROM passes p WHERE p.id=(SELECT id FROM spec_pass)`,
    params: spec.params,
  };
}
