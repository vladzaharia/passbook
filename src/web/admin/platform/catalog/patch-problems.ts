import { ENTITLEMENT_KEYS } from '@/shared/contracts/entitlements.ts';
import { ENTITLEMENT_LABEL } from '@/shared/copy/entitlements.ts';
import { type CellIssue, cellId } from './draft-edits.ts';
import type { Matrix } from './matrix-model.ts';

/** What a refused PATCH (422 CATALOG_PATCH_INVALID) names: cells it can place, and the rest as text. */
export interface PatchProblems {
  /** Message by `cellId`. */
  cells: ReadonlyMap<string, string>;
  /** Every problem as a sentence, placed or not. */
  list: string[];
}

/**
 * The problem's detail is `Invalid: value for <plan>.<key>, <plan>.<key> set and removed, key <key> (<plan>), key <key>.`
 * Keys hold dots, so a plan is whichever plan id prefixes the pair.
 */
export function readPatchProblems(detail: string, matrix: Matrix): PatchProblems {
  const cells = new Map<string, string>();
  const list: string[] = [];
  const planIds = matrix.plans.map((p) => p.id);
  const keys = ENTITLEMENT_KEYS as readonly string[];
  const pair = (text: string) => {
    const plan = planIds.find((p) => text.startsWith(`${p}.`));
    const key = plan ? text.slice(plan.length + 1) : undefined;
    return plan && key && keys.includes(key) ? { plan, key } : undefined;
  };
  const note = (plan: string, key: string, what: string) => {
    const label = ENTITLEMENT_LABEL[key as keyof typeof ENTITLEMENT_LABEL];
    const name = matrix.plans.find((p) => p.id === plan)?.name ?? plan;
    cells.set(cellId(plan, key), what);
    list.push(`${label}, ${name}: ${what}`);
  };
  for (const item of detail
    .replace(/^Invalid:\s*/, '')
    .replace(/\.$/, '')
    .split(', ')) {
    const value = /^value for (.+)$/.exec(item);
    const both = /^(.+) set and removed$/.exec(item);
    const unknown = /^key (\S+) \((\S+)\)$/.exec(item);
    const at = pair(value?.[1] ?? both?.[1] ?? '');
    if (at && value) note(at.plan, at.key, 'Not a valid value.');
    else if (at && both) note(at.plan, at.key, 'Set and removed.');
    else if (unknown?.[1] && unknown[2] && planIds.includes(unknown[2]))
      cells.set(cellId(unknown[2], unknown[1]), 'Unknown feature.');
    if (!at) list.push(item ? `${item}.` : '');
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
