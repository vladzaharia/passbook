import type { SettingsView } from '@/web/ui/settings/index.ts';
import type { CustomerAt } from './api.ts';

/** What the sheet has changed and not saved: values by group key, groups sent back to inherit, a look. */
export interface CustomerDraft {
  preset: string | null;
  groups: Readonly<Record<string, unknown>>;
  reset: readonly string[];
}

export const EMPTY_DRAFT: CustomerDraft = { preset: null, groups: {}, reset: [] };

export const changeCount = (draft: CustomerDraft): number =>
  Object.keys(draft.groups).length + draft.reset.length + (draft.preset ? 1 : 0);

export const asRecord = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

/** The server's view with the draft laid over it, so the sheet and the preview read one thing. */
export function localView(view: SettingsView, draft: CustomerDraft): SettingsView {
  return {
    ...view,
    presets: draft.preset
      ? view.presets.map((p) =>
          p.gallery === 'look' ? { ...p, id: draft.preset ?? p.id, source: view.level } : p,
        )
      : view.presets,
    groups: view.groups.map((g) => {
      if (g.key in draft.groups)
        return {
          ...g,
          source: view.level,
          value: draft.groups[g.key] as SettingsView['groups'][number]['value'],
        };
      if (draft.reset.includes(g.key)) {
        return { ...g, source: g.parentSource, value: g.parentValue };
      }
      return g;
    }),
  };
}

export const setGroup = (draft: CustomerDraft, key: string, value: unknown): CustomerDraft => ({
  ...draft,
  groups: { ...draft.groups, [key]: value },
  reset: draft.reset.filter((k) => k !== key),
});

/** Back to the parent's value. Only a group the server stores here needs a write to clear it. */
export function resetGroup(view: SettingsView, draft: CustomerDraft, key: string): CustomerDraft {
  const { [key]: _gone, ...groups } = draft.groups;
  const stored = view.groups.find((g) => g.key === key)?.source === view.level;
  const reset = stored && !draft.reset.includes(key) ? [...draft.reset, key] : draft.reset;
  return { ...draft, groups, reset };
}

/** A look fills the draft: its groups go back to inherit and the preset id is written. */
export function applyLook(
  view: SettingsView,
  draft: CustomerDraft,
  id: string,
  replaces: readonly string[],
): CustomerDraft {
  return replaces.reduce<CustomerDraft>((d, key) => resetGroup(view, d, key), {
    ...draft,
    preset: id,
  });
}

const VERDICT_KEYS = ['style', 'layout', 'arrows', 'fill', 'glyphSize', 'caps', 'routeStyle'];
const ROUTE_KEYS = ['route', 'routes', 'deskRoute', 'holdRoute'];
const SLOTS = ['in', 'out', 'value', 'hold', 'desk'];

/** One stored key a group owns: where it lives and which key of the group's value feeds it. */
interface Leaf {
  path: readonly string[];
  from?: string;
}

const leaves = (key: string, session: boolean): Leaf[] => {
  if (key === 'modules') return [{ path: ['modules'] }];
  if (key === 'timing') return [{ path: ['dwell'] }];
  if (key === 'verdict') return VERDICT_KEYS.map((k) => ({ path: ['verdict', k], from: k }));
  if (key === 'routes') return ROUTE_KEYS.map((k) => ({ path: ['verdict', k], from: k }));
  if (key !== 'words') return [];
  const slots = SLOTS.map((k) => ({ path: ['verdict', session ? 'words' : 'slots', k], from: k }));
  return session
    ? [
        ...slots,
        { path: ['welcome'], from: 'welcome' },
        { path: ['refusedLine'], from: 'refusedLine' },
      ]
    : slots;
};

const empty = (v: unknown) =>
  v === undefined ||
  v === null ||
  v === '' ||
  (typeof v === 'object' && !Array.isArray(v) && !Object.keys(v as object).length);

/** Sets or, for an empty value, removes one stored key and prunes the objects it leaves empty. */
function setLeaf(root: Record<string, unknown>, path: readonly string[], value: unknown): void {
  const [head, ...rest] = path;
  if (head === undefined) return;
  if (rest.length === 0) {
    if (empty(value)) delete root[head];
    else root[head] = value;
    return;
  }
  const child = asRecord(root[head]);
  setLeaf(child, rest, value);
  if (Object.keys(child).length) root[head] = child;
  else delete root[head];
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The stored customer block with the draft merged in. Everything the sheet does not edit stays as
 * stored (brightness, a key a later version adds); an edited group writes the keys it changed,
 * all of them when the level takes the group over, and a group sent back to inherit loses its keys.
 */
export function mergeCustomer(
  at: CustomerAt,
  base: SettingsView,
  draft: CustomerDraft,
  stored: unknown,
): Record<string, unknown> {
  const out = structuredClone(asRecord(stored));
  const session = at.level === 'session';
  for (const key of draft.reset) {
    for (const leaf of leaves(key, session)) setLeaf(out, leaf.path, undefined);
  }
  for (const [key, raw] of Object.entries(draft.groups)) {
    const was = base.groups.find((g) => g.key === key);
    const owned = was?.source === base.level;
    const next = asRecord(raw);
    const prev = asRecord(was?.value);
    for (const leaf of leaves(key, session)) {
      const from = leaf.from;
      const nv = from ? next[from] : raw;
      if (owned && same(nv, from ? prev[from] : was?.value)) continue;
      setLeaf(out, leaf.path, nv);
    }
  }
  if (!session) {
    if (draft.preset) out.preset = draft.preset;
    else if (draft.reset.includes('look')) delete out.preset;
  }
  return out;
}

/**
 * What the page holds for the level, whole: a scanner's `settings.display`, a device's `overrides`,
 * a session's `settings.customer`. The save sends it back with only the customer block changed.
 */
export const storedCustomer = (at: CustomerAt, stored: unknown): unknown =>
  at.level === 'setup'
    ? asRecord(stored).customer
    : at.level === 'device'
      ? asRecord(asRecord(stored).display).customer
      : stored;

/** The PATCH body for one level, to the endpoint the scanner or session page already uses. */
export function saveBody(
  at: CustomerAt,
  base: SettingsView,
  draft: CustomerDraft,
  stored: unknown,
  revision?: number,
) {
  const customer = mergeCustomer(at, base, draft, storedCustomer(at, stored));
  const container = asRecord(stored);
  if (at.level === 'setup') return { settings: { display: { ...container, customer } } };
  if (at.level === 'device') {
    const display = { ...asRecord(container.display), customer };
    return { overrides: { ...container, display }, revision };
  }
  return { settings: { customer }, revision };
}
