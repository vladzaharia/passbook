import type { z } from 'zod';
import type { UpdateScannerSetupSchema } from '@/shared/contracts/scan-setups.ts';
import type { UpdateScanningDeviceSchema } from '@/shared/contracts/scanning-sessions.ts';
import type { UpdateScanningSessionSchema } from '@/shared/contracts/scanning-sessions-lifecycle.ts';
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
  if (key === 'buddy' || key === 'scenes' || key === 'brightness') return [{ path: [key] }];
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

/** Only a missing value or an empty one is a delete: `null` (route "None") is stored. */
const empty = (v: unknown) =>
  v === undefined ||
  v === '' ||
  (typeof v === 'object' && v !== null && !Array.isArray(v) && !Object.keys(v).length);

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
 * A slot word is `{word}` on a scanner, setup or device and a bare string on a session; an older
 * stored shape is turned into the level's own, so one save never carries a shape the server refuses.
 */
function normaliseWords(out: Record<string, unknown>, session: boolean): void {
  const verdict = asRecord(out.verdict);
  const key = session ? 'words' : 'slots';
  const words = asRecord(verdict[key]);
  for (const [slot, raw] of Object.entries(words)) {
    if (session && typeof raw !== 'string') {
      const word = asRecord(raw).word;
      if (typeof word === 'string') words[slot] = word;
      else delete words[slot];
    } else if (!session && typeof raw === 'string') words[slot] = { word: raw };
  }
}

const slotValue = (value: unknown, session: boolean): unknown => {
  if (value === '') return undefined;
  return !session && typeof value === 'string' ? { word: value } : value;
};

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
  normaliseWords(out, session);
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
      setLeaf(out, leaf.path, leaf.path[1] === 'slots' ? slotValue(nv, session) : nv);
    }
  }
  if (!session) {
    if (draft.preset) out.preset = draft.preset;
    else if (draft.reset.includes('look')) delete out.preset;
  }
  return out;
}

/**
 * Sound lives beside `display`, not in it. A write is the new value; a reset is `null`, which
 * removes the key so the level follows its parent again. Undefined: untouched.
 */
function soundChange(base: SettingsView, draft: CustomerDraft): boolean | null | undefined {
  if (typeof draft.groups.sound === 'boolean') {
    // A value this level already holds is not written again.
    const was = base.groups.find((g) => g.key === 'sound');
    return was?.source === base.level && was.value === draft.groups.sound
      ? undefined
      : draft.groups.sound;
  }
  return draft.reset.includes('sound') ? null : undefined;
}

const SCREEN_LEAVES = ['buddy', 'scenes', 'brightness'] as const;

/**
 * A session's Screen keys: `settings.display.customer`, merged per key by the server. A write is
 * the value, a reset is `null`; a value the session already holds is not sent again.
 */
function sessionScreen(base: SettingsView, draft: CustomerDraft): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of SCREEN_LEAVES) {
    if (key in draft.groups) {
      const was = base.groups.find((g) => g.key === key);
      if (was?.source === base.level && same(was.value, draft.groups[key])) continue;
      out[key] = draft.groups[key];
    } else if (draft.reset.includes(key)) out[key] = null;
  }
  return out;
}

/**
 * Buddy off hides Scenes, so a scenes draft goes with it: nothing the sheet no longer shows is
 * saved.
 */
export function settle(base: SettingsView, draft: CustomerDraft): CustomerDraft {
  const buddy = localView(base, draft).groups.find((g) => g.key === 'buddy');
  if (buddy?.source === 'default' || buddy?.value !== false || !('scenes' in draft.groups)) {
    return draft;
  }
  const { scenes: _gone, ...groups } = draft.groups;
  return { ...draft, groups };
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

type SetupBody = z.input<typeof UpdateScannerSetupSchema>;
type DeviceBody = z.input<typeof UpdateScanningDeviceSchema>;
type SessionBody = z.input<typeof UpdateScanningSessionSchema>;

/**
 * The PATCH body for one level, to the endpoint the scanner or session page already uses. The
 * merged customer block is checked by the write schema in the tests, so the casts name the
 * target shape and nothing else.
 */
export function setupBody(
  at: CustomerAt,
  base: SettingsView,
  draft: CustomerDraft,
  stored: unknown,
  revision: number,
): SetupBody {
  const customer = mergeCustomer(at, base, draft, storedCustomer(at, stored));
  const sound = soundChange(base, draft);
  const settings = {
    display: { ...asRecord(stored), customer },
    ...(sound !== undefined ? { sound } : {}),
  };
  return { settings, revision } as SetupBody;
}

export function deviceBody(
  at: CustomerAt,
  base: SettingsView,
  draft: CustomerDraft,
  stored: unknown,
  revision: number,
): DeviceBody {
  const customer = mergeCustomer(at, base, draft, storedCustomer(at, stored));
  const display = { ...asRecord(asRecord(stored).display), customer };
  // The overrides are replaced whole: a removed key is simply left out.
  const { sound: _was, ...rest } = asRecord(stored);
  const sound = soundChange(base, draft);
  const kept = sound === undefined ? asRecord(stored).sound : (sound ?? undefined);
  const overrides = { ...rest, display, ...(kept === undefined ? {} : { sound: kept }) };
  return { overrides, revision } as DeviceBody;
}

const SESSION_KEYS = ['welcome', 'refusedLine', 'greet', 'showReady', 'showDraft'];

/** The session schema is strict: it takes these keys and `verdict.words`, nothing else. */
function onlySessionKeys(customer: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of SESSION_KEYS) if (customer[key] !== undefined) out[key] = customer[key];
  const words = asRecord(customer.verdict).words;
  if (words !== undefined) out.verdict = { words };
  return out;
}

export function sessionBody(
  at: CustomerAt,
  base: SettingsView,
  draft: CustomerDraft,
  stored: unknown,
  revision: number,
): SessionBody {
  const customer = onlySessionKeys(mergeCustomer(at, base, draft, storedCustomer(at, stored)));
  const screen = sessionScreen(base, draft);
  const sound = soundChange(base, draft);
  const settings = {
    customer,
    ...(Object.keys(screen).length ? { display: { customer: screen } } : {}),
    ...(sound !== undefined ? { sound } : {}),
  };
  return { settings, revision } as SessionBody;
}
