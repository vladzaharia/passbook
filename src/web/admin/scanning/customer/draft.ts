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

const pick = (from: Record<string, unknown>, keys: readonly string[]) =>
  Object.fromEntries(keys.filter((k) => from[k] !== undefined).map((k) => [k, from[k]]));

/** The stored customer display the level owns, whole, built from the local view. */
export function ownedDisplay(view: SettingsView): Record<string, unknown> {
  const owned = new Map(view.groups.filter((g) => g.source === view.level).map((g) => [g.key, g]));
  const out: Record<string, unknown> = {};
  const look = view.presets.find((p) => p.gallery === 'look');
  if (look && look.source === view.level && look.id !== 'auto') out.preset = look.id;
  else if (look && look.source === view.level) out.preset = 'auto';
  const modules = owned.get('modules')?.value;
  if (Array.isArray(modules)) out.modules = modules;
  const timing = owned.get('timing')?.value;
  if (timing !== null && timing !== undefined) out.dwell = timing;
  const verdict: Record<string, unknown> = {
    ...pick(asRecord(owned.get('verdict')?.value), VERDICT_KEYS),
    ...pick(asRecord(owned.get('routes')?.value), ROUTE_KEYS),
  };
  const words = owned.get('words')?.value;
  if (words !== null && words !== undefined) verdict.slots = asRecord(words);
  if (Object.keys(verdict).length) out.verdict = verdict;
  return out;
}

/** The session's own words: one string per slot, plus the welcome and the refused line. */
export function sessionCustomer(view: SettingsView): Record<string, unknown> {
  const words = asRecord(
    view.groups.find((g) => g.key === 'words' && g.source === view.level)?.value,
  );
  const slots = pick(words, SLOTS);
  const out: Record<string, unknown> = {};
  if (typeof words.welcome === 'string') out.welcome = words.welcome;
  if (typeof words.refusedLine === 'string') out.refusedLine = words.refusedLine;
  if (Object.keys(slots).length) out.verdict = { words: slots };
  return out;
}

/** The PATCH body for one level, to the endpoint the scanner or session page already uses. */
export function saveBody(at: CustomerAt, view: SettingsView, revision?: number) {
  if (at.level === 'setup') return { settings: { display: { customer: ownedDisplay(view) } } };
  if (at.level === 'device') {
    return { overrides: { display: { customer: ownedDisplay(view) } }, revision };
  }
  return { settings: { customer: sessionCustomer(view) }, revision };
}
