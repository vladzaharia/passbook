/**
 * The print allow-list for block text (03 3.4) and the scope a block evaluates in. Block text is
 * the scan display's `{{root.path|filter}}`, parsed and formatted by its code; this file only says
 * which roots and filters print may use. No clock, no scan context, no elapsed-time formats.
 */
import { DEFAULT_TIME_ZONE } from '../../../shared/time-zone.ts';
import {
  type EvalCtx,
  evalString,
  interpolationCount,
  isKnownFilter,
  parseParts,
  SCOPE_ROOTS,
  type ScanDisplayScope,
  splitPath,
} from '../../template/scan-display/text.ts';
import type { Json } from '../../types.ts';
import type { LayoutContent } from '../layout-types.ts';
import { roleOfPath } from './scope-roles.ts';

export const PRINT_ROOTS: ReadonlySet<string> = new Set([
  'holder',
  'inputs',
  'fields',
  'pass',
  'event',
  'access',
]);
export const PRINT_FILTERS: ReadonlySet<string> = new Set([
  'date',
  'time',
  'datetime',
  'day',
  'count',
  'money',
  'upper',
]);
/** The only `pass.*` paths: never a code, serial or token. */
export const PRINT_PASS_KEYS: ReadonlySet<string> = new Set([
  'type',
  'seat',
  'validFrom',
  'validUntil',
]);
export const MAX_BLOCK_REFS = 8;

const KNOWN_ROOTS: ReadonlySet<string> = new Set(SCOPE_ROOTS);

/** Why a block text cannot print, or null. */
export function textProblem(text: string): string | null {
  const { parts, error } = parseParts(text);
  if (!parts) return error;
  if (interpolationCount(text) > MAX_BLOCK_REFS)
    return `At most ${MAX_BLOCK_REFS} references per text.`;
  for (const part of parts) {
    if (part.path !== undefined) {
      const split = splitPath(part.path);
      if (!split) return `${part.path} is not a path.`;
      // A bare first segment that is not a root is a template input.
      if (KNOWN_ROOTS.has(split.root) && !PRINT_ROOTS.has(split.root))
        return `${split.root} is not available on paper.`;
      // `fields[x]` picks its key from an input at render: no save-time key check could see it.
      if (split.root === 'fields' && split.rest.some((t) => t.startsWith('[')))
        return 'fields takes a plain key.';
      if (split.root === 'pass' && !PRINT_PASS_KEYS.has(split.rest[0] ?? ''))
        return `pass.${split.rest[0] ?? ''} is not available on paper.`;
      // Past the root checks, a path no role supplies would draw empty on every pass.
      if (split.root !== 'fields' && roleOfPath(split.root, split.rest) === undefined)
        return `${part.path} is not available on paper.`;
    }
    if (
      part.filter !== undefined &&
      !(isKnownFilter(part.filter) && PRINT_FILTERS.has(part.filter))
    )
      return `${part.filter} is not available on paper.`;
  }
  return null;
}

/** The `fields.<key>` keys a text reads, for the template's credential checks. */
export function fieldKeysOf(text: string): string[] {
  const { parts } = parseParts(text);
  return (parts ?? []).flatMap((p) => {
    const split = p.path === undefined ? null : splitPath(p.path);
    return split?.root === 'fields' && split.rest[0] ? [split.rest[0]] : [];
  });
}

const flat = (v: string | readonly string[] | undefined): string | undefined =>
  v === undefined ? undefined : typeof v === 'string' ? v : v.join(', ');

const present = (o: Record<string, Json | undefined>): Record<string, Json> =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Record<string, Json>;

/** What a block can read: the pass's display values, never its codes. Dates are ISO, so a filter can format them. */
export function printScope(c: LayoutContent): ScanDisplayScope {
  const role = (name: string) => c.scope?.[name] ?? flat(c.roles[name]);
  const when = (name: string): Json | undefined => {
    const at = c.times?.[name];
    return at === undefined ? role(name) : new Date(at).toISOString();
  };
  return {
    holder: present({ name: role('holder') }),
    event: present({
      title: role('title'),
      venue: role('venue'),
      address: role('address'),
      room: role('room'),
      start: when('start'),
      end: when('end'),
      doors: when('doors'),
    }),
    pass: present({
      type: role('type'),
      seat: role('seat'),
      validFrom: when('validFrom'),
      validUntil: when('validUntil'),
    }),
    fields: present(
      Object.fromEntries(Object.entries(c.fields ?? {}).map(([k, v]) => [k, flat(v)])),
    ),
    inputs: {},
    access: {},
  };
}

/** A block text for this pass; empty when anything it binds is empty or refused. */
export function evalBlockText(source: string, c: LayoutContent): string {
  if (textProblem(source) !== null) return '';
  const ctx: EvalCtx = {
    scope: printScope(c),
    locale: 'en-US',
    timeZone: c.zone ?? DEFAULT_TIME_ZONE,
    now: 0,
  };
  return evalString(source, ctx);
}
