/**
 * Slot bindings for print designs (01 2.6, 3.1): a slot reads a content role, a template field, an
 * expression or fixed text. Values come out keyed by the binding, not the slot, so a design switch
 * with the same bindings leaves the paper hash alone. Every value passes the credential guard: a
 * scan code, serial, barcode message, non-public lookup value or capability link never reaches a
 * print. Snapshot roles (a count taken at print time) are never bound here.
 */

import { hasCapability } from '../../shared/capability-patterns.ts';
import { CODE_FIELD_LINKS, linkField, resolveCodeLink } from '../print/blocks/code-link.ts';
import type { Block } from '../print/blocks/schema.ts';
import { textRolesIn } from '../print/blocks/scope-roles.ts';
import { roleKind } from '../print/roles.ts';
import type { Binding } from '../print/schema-base.ts';
import type { Expr } from '../types.ts';
import { ExprError } from './expr.ts';
import { blockListsOf, fieldKeysIn, rolesIn } from './paper-blocks.ts';
import { arrayRoles, type PaperArrays, type PaperDay } from './paper-content-arrays.ts';
import type { PaperExtras, SlotEdit } from './paper-extras.ts';

export type { PaperArrays, PaperDay };
export type PaperBound = string | readonly string[] | readonly PaperDay[];
export type SlotBinding =
  | { role: string }
  | { field: string }
  | { expr: string }
  | { text: string };

/** The part of `PaperContent` a role reads. */
export interface RoleSource extends PaperArrays {
  brand: string;
  title: string;
  kicker: string;
  noun: string;
  start?: string;
  end?: string;
  doors?: string;
  validFrom?: string;
  validUntil?: string;
  zone?: string;
  zoneNamed?: boolean;
  venue?: string;
  address?: string;
  room?: string;
  directions?: string;
  holder?: string;
  type?: string;
  seat?: { section?: string; row?: string; seat?: string };
  facts: { text: string }[];
  items?: string[];
  hero?: { zone?: string; plate?: string; offer?: string; offerNote?: string; name?: string };
  info: Readonly<Record<string, string | undefined>>;
  bring: string[];
  help: string[];
  terms?: string;
  extras: { text: string }[];
}

const MAX_LIST = 40;
const MIN_CONTAINED = 8;

export const bindingKey = (b: SlotBinding): string => {
  const [kind, value] = Object.entries(b)[0] as [string, string];
  return `${kind}:${value}`;
};

/** The binding an org's slot edit sets, if any. */
export function editBinding(edit: SlotEdit): SlotBinding[] {
  if (edit.hide) return [];
  if (edit.role !== undefined) return [{ role: edit.role }];
  if (edit.field !== undefined) return [{ field: edit.field }];
  if (edit.expr !== undefined) return [{ expr: edit.expr }];
  if (edit.text !== undefined) return [{ text: edit.text }];
  return [];
}

/** A slot's binding after the org's edits: an edit's binding wins, `hide` removes it. */
export function effectiveBindings(
  slots: Iterable<{ id: string; bind?: Binding }>,
  edits: ReadonlyMap<string, SlotEdit>,
): Map<string, SlotBinding> {
  const out = new Map<string, SlotBinding>();
  for (const { id, bind } of slots) {
    const edit = edits.get(id);
    if (edit?.hide) continue;
    const bound = (edit ? editBinding(edit)[0] : undefined) ?? bind;
    if (bound) out.set(id, bound);
  }
  return out;
}

export const credentialGuard =
  (credentials: ReadonlySet<string>) =>
  (value: string): boolean => {
    const v = value.trim();
    if (credentials.has(v) || hasCapability(v)) return true;
    for (const c of credentials) if (c.length >= MIN_CONTAINED && v.includes(c)) return true;
    return false;
  };

const one = (v: string | undefined): PaperBound | undefined => (v ? v : undefined);

/** A content role's value; a snapshot or schedule role has none (the engine reads those at print). */
export function roleValue(role: string, c: RoleSource): PaperBound | undefined {
  const kind = roleKind(role);
  if (kind === undefined || kind === 'snapshot' || kind === 'schedule') return undefined;
  if (role.startsWith('info.')) return one(c.info[role.slice(5)]);
  switch (role) {
    case 'brand':
    case 'title':
    case 'kicker':
    case 'noun':
    case 'start':
    case 'end':
    case 'doors':
    case 'validFrom':
    case 'validUntil':
    case 'zone':
    case 'venue':
    case 'address':
    case 'room':
    case 'directions':
    case 'holder':
    case 'type':
    case 'terms':
      return one(c[role]);
    case 'section':
    case 'row':
    case 'seat':
      return one(c.seat?.[role]);
    case 'plate':
    case 'offer':
    case 'offerNote':
      return one(c.hero?.[role]);
    case 'permitZone':
      return one(c.hero?.zone);
    case 'heroName':
      return one(c.hero?.name);
    case 'facts':
      return c.facts.length ? c.facts.map((f) => f.text) : undefined;
    case 'extras':
      return c.extras.length ? c.extras.map((f) => f.text) : undefined;
    case 'items':
      return c.items?.length ? c.items : undefined;
    case 'bring':
      return c.bring.length ? c.bring : undefined;
    case 'help':
      return c.help.length ? c.help : undefined;
    case 'sessions':
      return c.sessions;
    case 'stops':
      return c.stops;
    case 'days':
      return c.days;
    case 'mrz':
      return c.mrz;
    default:
      return undefined;
  }
}

export interface BindContext {
  source: RoleSource;
  /** A template field's text, already past the credential guard. */
  field: (key: string) => string | undefined;
  /** An expression's value, evaluated without the `pass` scope. */
  evaluate: (expr: Expr) => unknown;
  isCredential: (value: string) => boolean;
}

const str = (v: unknown): string | undefined =>
  typeof v === 'string' || typeof v === 'number' ? String(v).trim() || undefined : undefined;

function bindingValue(b: SlotBinding, cx: BindContext): PaperBound | undefined {
  if ('role' in b) return roleValue(b.role, cx.source);
  if ('field' in b) return cx.field(b.field);
  if ('text' in b) return b.text;
  const v = cx.evaluate(b.expr);
  if (Array.isArray(v)) {
    const items = v.flatMap((x) => str(x) ?? []).slice(0, MAX_LIST);
    return items.length ? items : undefined;
  }
  return str(v);
}

const isDays = (v: PaperBound): v is readonly PaperDay[] =>
  typeof v !== 'string' && typeof v[0] === 'object';

/** Every binding's value for this pass, by binding key. A literal `text` is kept: it is the org's word. */
export function bindValues(
  bindings: Iterable<SlotBinding>,
  cx: BindContext,
): Record<string, PaperBound> {
  const out: Record<string, PaperBound> = {};
  for (const b of bindings) {
    const key = bindingKey(b);
    if (key in out) continue;
    const value = bindingValue(b, cx);
    if (value === undefined) continue;
    if (typeof value === 'string') {
      if (!cx.isCredential(value)) out[key] = value;
    } else if (isDays(value)) out[key] = value;
    else {
      const items = (value as readonly string[]).filter((s) => !cx.isCredential(s));
      if (items.length) out[key] = items;
    }
  }
  return out;
}

export interface PaperBackBlock {
  title?: string;
  lines: string[];
  /** Has pass values in it (a field or an expression); only these are hashed. */
  derived: boolean;
}

/** The org's back-of-card blocks for this pass. */
export function resolveBack(
  blocks: readonly ({ title?: string; text: string } | { title?: string; fields: string[] })[],
  cx: Pick<BindContext, 'field' | 'evaluate' | 'isCredential'>,
): PaperBackBlock[] {
  return blocks.flatMap((block) => {
    const derived = 'fields' in block || block.text.includes('{{');
    const raw =
      'fields' in block
        ? block.fields.flatMap((ref) => cx.field(ref.split('.').at(-1) ?? ref) ?? [])
        : (str(cx.evaluate(block.text)) ?? '').split('\n');
    const lines = raw.map((s) => s.trim()).filter((s) => s && !cx.isCredential(s));
    return lines.length ? [{ ...(block.title ? { title: block.title } : {}), lines, derived }] : [];
  });
}

/** Adds the array roles, the bound values and the back blocks to a built content. */
export function withBindings<T extends RoleSource>(
  content: T,
  o: {
    field: (...keys: string[]) => string | undefined;
    evalExpr: (e: Expr) => unknown;
    credentials: ReadonlySet<string>;
    /** The org's time zone: a `Z` instant reads in it. */
    orgZone?: string | null | undefined;
    /** The org's public site origin: the only host a field link may resolve to. */
    orgSite?: string | undefined;
    /** The resolved design's slots; the org's edits apply to these and to no other id. */
    slots?: Iterable<{ id: string; bind?: Binding; baseline?: readonly Block[] }>;
    design: Pick<PaperExtras, 'custom' | 'back' | 'blocks'>;
  },
): T & PaperArrays & { bound?: Record<string, PaperBound>; back?: PaperBackBlock[] } {
  const isCredential = credentialGuard(o.credentials);
  const arrays = arrayRoles(content, o.field, o.orgZone);
  // The pass's own lists are guarded here too: an item with a credential in it is dropped.
  for (const key of ['sessions', 'stops'] as const) {
    const items = arrays[key]?.filter((s) => !isCredential(s));
    if (items?.length) arrays[key] = items;
    else delete arrays[key];
  }
  const cx: BindContext = {
    source: { ...content, ...arrays },
    field: (key) => o.field(key),
    evaluate: (e) => {
      try {
        return o.evalExpr(e);
      } catch (error) {
        if (!(error instanceof ExprError)) throw error;
        return undefined;
      }
    },
    isCredential,
  };
  const slots = [...(o.slots ?? [])];
  const bound = bindValues(
    effectiveBindings(slots, o.design.custom?.slots ?? new Map()).values(),
    cx,
  );
  const back = resolveBack(o.design.back ?? [], cx);
  // Block text reads template fields by key; bind the ones no slot already did.
  const lists: (readonly Block[] | undefined)[] = Object.values(blockListsOf(o.design));
  for (const s of slots) if (s.baseline) lists.push(s.baseline);
  for (const key of fieldKeysIn(lists)) {
    const value = o.field(key);
    if (value !== undefined && !(`field:${key}` in bound) && !isCredential(value))
      bound[`field:${key}`] = value;
  }
  // Roles the lists read (a `list`'s role, `terms`) are bound too, as a slot binding would.
  // So are the roles a text reads (`{{holder.name}}`, `{{event.start}}`), with the guard a slot's role gets.
  for (const role of [...rolesIn(lists), ...textRolesIn(lists)]) {
    const v = roleValue(role, cx.source);
    const items = typeof v === 'string' ? [v] : Array.isArray(v) ? v : undefined;
    const kept = items?.filter((x): x is string => typeof x === 'string' && !isCredential(x));
    if (kept?.length && !(`role:${role}` in bound))
      bound[`role:${role}`] = typeof v === 'string' ? (kept[0] as string) : kept;
  }
  // Dark until 6S: a code's field link binds as a resolved https URL, never the raw field value.
  if (CODE_FIELD_LINKS)
    for (const list of lists)
      for (const b of list ?? []) {
        const key = linkField(b);
        const url =
          key === undefined
            ? undefined
            : resolveCodeLink(o.field(key), { orgSite: o.orgSite, isCredential });
        if (key !== undefined && url) bound[`link:${key}`] = url;
      }
  return {
    ...content,
    ...arrays,
    ...(Object.keys(bound).length ? { bound } : {}),
    ...(back.length ? { back } : {}),
  };
}
