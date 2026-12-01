import {
  CATALOG_PATCH_ISSUE_CODES,
  type CatalogPatchIssueCode,
} from '@/shared/contracts/catalog-drafts.ts';
import { ENTITLEMENT_KEYS } from '@/shared/contracts/entitlements.ts';
import { ENTITLEMENT_LABEL } from '@/shared/copy/entitlements.ts';
import { type CellIssue, cellId } from './draft-edits.ts';
import type { Matrix } from './matrix-model.ts';

/** What a refused PATCH (422 CATALOG_PATCH_INVALID or CATALOG_PATCH_UNKNOWN) names: cells it can place, and the rest as text. */
export interface PatchProblems {
  /** Message by `cellId`. */
  cells: ReadonlyMap<string, string>;
  /** Every problem as a sentence, placed or not. */
  list: string[];
}

export interface PatchIssue {
  path: string;
  message: string;
  code?: string | undefined;
}

const ISSUE_COPY: Record<CatalogPatchIssueCode, string> = {
  unknown_key: 'Unknown feature.',
  null_not_allowed: 'Needs a value.',
  invalid_value: 'Not a valid value.',
  set_and_removed: 'Set and removed.',
  unknown: 'Not found.',
};

const copyFor = (issue: PatchIssue): string =>
  (CATALOG_PATCH_ISSUE_CODES as readonly string[]).includes(issue.code ?? '')
    ? ISSUE_COPY[issue.code as CatalogPatchIssueCode]
    : issue.message;

/** An RFC 6901 pointer's segments, unescaped. */
const segments = (path: string): string[] =>
  path
    .split('/')
    .slice(1)
    .map((s) => s.replaceAll('~1', '/').replaceAll('~0', '~'));

/** Reads the problem's `issues`: `/planValues/<plan>/<key>` and `/removeValues/<plan>/<key>` are cells. */
export function readPatchProblems(issues: readonly PatchIssue[], matrix: Matrix): PatchProblems {
  const cells = new Map<string, string>();
  const list: string[] = [];
  const keys = ENTITLEMENT_KEYS as readonly string[];
  const planName = (id: string) => matrix.plans.find((p) => p.id === id)?.name;
  for (const issue of issues) {
    const [area, plan, key, ...rest] = segments(issue.path);
    const cellArea = area === 'planValues' || area === 'removeValues';
    const name = plan ? planName(plan) : undefined;
    if (cellArea && plan && key && rest.length === 0 && name && keys.includes(key)) {
      const what = copyFor(issue);
      cells.set(cellId(plan, key), what);
      list.push(`${ENTITLEMENT_LABEL[key as keyof typeof ENTITLEMENT_LABEL]}, ${name}: ${what}`);
    } else if (cellArea && plan && !key) {
      list.push(`${name ?? plan}: ${copyFor(issue)}`);
    } else list.push(issue.message);
  }
  return { cells, list: list.filter(Boolean) };
}

/** The cells' issues with each cell the draft refused added as an error. */
export function withRefused(
  issues: ReadonlyMap<string, CellIssue[]>,
  refused: PatchProblems['cells'] | undefined,
): ReadonlyMap<string, CellIssue[]> {
  if (!refused?.size) return issues;
  const out = new Map(issues);
  for (const [id, message] of refused)
    out.set(id, [...(out.get(id) ?? []), { severity: 'error', message }]);
  return out;
}
