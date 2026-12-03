/**
 * Whether a block's bindings resolve on a template (03 3.4). One rule for the save-time issue
 * check, for the baseline a template draws, and for the baseline the designer stores on a first edit.
 */
import { blockTexts } from './kinds.ts';
import type { Block } from './schema.ts';
import { fieldKeysOf } from './scope.ts';

/** What a template offers a block: its pass field keys and how many print fields it declares. */
export interface BindScope {
  /** Pass field keys; absent when the template's fields are not known. */
  knownFields?: ReadonlySet<string> | undefined;
  /** Count of `paper.fields`. */
  printedFields?: number | undefined;
}

/** The scope a drawing has when it knows no template: what the pass content carries. */
export function contentScope(c: {
  fields?: Readonly<Record<string, unknown>> | undefined;
  extras?: readonly unknown[] | undefined;
}): BindScope {
  return {
    knownFields: c.fields ? new Set(Object.keys(c.fields)) : undefined,
    printedFields: c.extras?.length ?? 0,
  };
}

/** Roles read from a pass field of the same name; without it the list is empty. */
const FIELD_ROLES = new Set(['sessions', 'stops', 'items']);

/** The field keys a pass.json declares, in any group of any style. */
export function passFieldKeys(passJson: unknown): Set<string> {
  const known = new Set<string>();
  if (!passJson || typeof passJson !== 'object') return known;
  for (const dict of Object.values(passJson as Record<string, unknown>)) {
    if (!dict || typeof dict !== 'object' || Array.isArray(dict)) continue;
    for (const list of Object.values(dict as Record<string, unknown>))
      if (Array.isArray(list))
        for (const f of list) known.add(String((f as { key?: unknown } | null)?.key));
  }
  return known;
}

/** The scope a template document gives its baseline: its print fields and the pass field keys it declares. */
export function paperBindScope(paper: unknown, passJson: unknown): BindScope {
  const printed = (paper as { fields?: unknown } | null | undefined)?.fields;
  const known = passFieldKeys(passJson);
  return {
    printedFields: Array.isArray(printed) ? printed.length : 0,
    ...(known.size > 0 ? { knownFields: known } : {}),
  };
}

/** Why the block binds something this template does not have, or null. */
export function bindProblem(scope: BindScope, b: Block): string | null {
  if (b.kind === 'columns' && b.source === 'fields' && !scope.printedFields)
    return 'Columns from fields needs fields in the print settings.';
  if (b.kind === 'list' && b.role === 'extras' && !scope.printedFields)
    return 'This list needs fields in the print settings.';
  const { knownFields } = scope;
  if (
    b.kind === 'list' &&
    b.role &&
    FIELD_ROLES.has(b.role) &&
    knownFields &&
    !knownFields.has(b.role)
  )
    return `The pass has no ${b.role} field.`;
  if (!knownFields) return null;
  for (const { text } of blockTexts(b))
    for (const key of fieldKeysOf(text))
      if (!knownFields.has(key)) return `The template has no field "${key}".`;
  return null;
}

/** A baseline block list for a template: blocks that bind nothing it has are left out, nothing is raised. */
export function baselineForTemplate<B extends Block>(blocks: readonly B[], scope: BindScope): B[] {
  return blocks.filter((b) => bindProblem(scope, b) === null);
}

/** `baselineForTemplate` for every region of a baseline; regions left empty are omitted. */
export function baselinesForTemplate<R extends string, B extends Block>(
  lists: Partial<Record<R, readonly B[]>>,
  scope: BindScope,
): Partial<Record<R, B[]>> {
  const out: Partial<Record<R, B[]>> = {};
  for (const [r, list] of Object.entries(lists) as [R, readonly B[] | undefined][]) {
    const kept = baselineForTemplate(list ?? [], scope);
    if (kept.length > 0) out[r] = kept;
  }
  return out;
}
