import { AIRLINE_URL_KEYS, EVENT_URL_KEYS } from '../../../passkit/schema/constants.ts';
import { type Slot, slotTargets } from '../../../passkit/template/actionable.ts';
import type { PassJson } from '../../../passkit/types.ts';
import type { LinkChange } from '../../../shared/contracts/template-releases.ts';

interface Side {
  passJson: PassJson;
  manifest?: unknown;
}

const SLOT_LABEL: Record<Slot, string> = { text: '', barcode: 'Barcode ', action: 'Action ' };

function kindOf(target: string): string {
  if (target.startsWith('mailto:')) return 'email';
  if (target.startsWith('tel:')) return 'phone';
  return 'URL';
}

/** Actionable targets by label, bindings the gate cannot reduce left out (the binding rows cover them). */
function targetsOf(side: Side | null): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  if (!side) return out;
  // The top-level link keys have their own rows (URL_KEYS below); the gate walk reports them as well.
  const keyed = new Set(URL_KEYS.map((k) => urlKey(side.passJson, k)));
  for (const { target, slot, id } of slotTargets(side.passJson, side.manifest)) {
    if (id || keyed.has(target)) continue;
    const kind = kindOf(target);
    const label = `${SLOT_LABEL[slot]}${SLOT_LABEL[slot] ? kind : kind[0]?.toUpperCase() + kind.slice(1)}`;
    const set = out.get(label) ?? new Set<string>();
    set.add(target);
    out.set(label, set);
  }
  return out;
}

const rec = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** What every binding reads, by where it writes. A binding's value is its text: a host inside `{{ }}` is part of it. */
function bindingsOf(side: Side | null): Map<string, string> {
  const out = new Map<string, string>();
  const list =
    rec(side?.manifest) && Array.isArray(side.manifest.bindings) ? side.manifest.bindings : [];
  for (const b of list) {
    if (!rec(b) || !rec(b.to)) continue;
    const to = b.to;
    const [head, used]: [string, string[]] =
      'barcode' in to
        ? [`Barcode ${String(to.barcode)}`, ['barcode']]
        : 'action' in to
          ? [`Action ${String(to.action)} ${String(to.prop ?? '')}`.trim(), ['action', 'prop']]
          : 'field' in to
            ? [`${[to.field].flat().join('.')} ${String(to.prop ?? 'value')}`, ['field', 'prop']]
            : 'pointer' in to
              ? [`Pointer ${String(to.pointer)}`, ['pointer']]
              : 'image' in to
                ? [`Image ${String(to.image)}`, ['image']]
                : ['Target', []];
    // Every other property of `to` is part of the key, so retargeting shows as removed + added.
    const extra = Object.fromEntries(Object.entries(to).filter(([k]) => !used.includes(k)));
    const where = Object.keys(extra).length ? `${head} ${canon(extra)}` : head;
    let label = `${where} reads`;
    for (let n = 2; out.has(label); n++) label = `${where} reads (${n})`;
    // The whole binding but `to`: a `when`, `remove` or `omitIfEmpty` change shows, not only its value.
    const { to: _to, ...rest } = b;
    const only = Object.keys(rest).length === 1 && typeof b.value === 'string';
    out.set(label, only ? (b.value as string) : canon(rest));
  }
  return out;
}

const canon = (v: unknown): string =>
  JSON.stringify(v, (_k, x) =>
    rec(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x,
  );

const WINDOW = 2000;
/** Cuts both sides to 2000 characters; when they share a long prefix, the window starts at the first difference. */
export function clipPair(a: string | null, b: string | null): [string | null, string | null] {
  if ((a?.length ?? 0) <= WINDOW && (b?.length ?? 0) <= WINDOW) return [a, b];
  let at = 0;
  if (a !== null && b !== null) while (at < a.length && a[at] === b[at]) at++;
  const start = Math.max(0, at - 100);
  const cut = (v: string | null) =>
    v === null || v.length <= WINDOW
      ? v
      : `${start > 0 ? '…' : ''}${v.slice(start, start + WINDOW - 2)}…`;
  return [cut(a), cut(b)];
}

/** Top-level keys that hold a link, kept as the author wrote them. */
export const URL_KEYS = [
  'appLaunchURL',
  'webServiceURL',
  ...EVENT_URL_KEYS,
  ...AIRLINE_URL_KEYS,
] as const;
const urlKey = (pass: PassJson | undefined, key: string): string | null => {
  const v = (pass as Record<string, unknown> | undefined)?.[key];
  return typeof v === 'string' ? v : null;
};

const make = (label: string, from: string | null, to: string | null): LinkChange => {
  const [f, t] = clipPair(from, to);
  return {
    label: label.slice(0, 200),
    kind: from === null ? 'added' : to === null ? 'removed' : 'changed',
    from: f,
    to: t,
  };
};

const hostOf = (target: string | null): string | null => {
  try {
    return target ? new URL(target).host || null : null;
  } catch {
    return null;
  }
};

/** Every URL, email, phone number, URL barcode and featured action added, removed or changed, and every barcode or action binding that now reads something else. */
export function linkChanges(from: Side | null, to: Side): LinkChange[] {
  const before = targetsOf(from);
  const after = targetsOf(to);
  const out: LinkChange[] = [];
  const oldHosts = new Set(
    [...before.values()].flatMap((set) => [...set].map(hostOf)).filter((h) => h !== null),
  );
  for (const label of new Set([...before.keys(), ...after.keys()])) {
    const was = [...(before.get(label) ?? [])].filter((t) => !after.get(label)?.has(t)).sort();
    const now = [...(after.get(label) ?? [])].filter((t) => !before.get(label)?.has(t)).sort();
    for (let i = 0; i < Math.max(was.length, now.length); i++)
      out.push(make(label, was[i] ?? null, now[i] ?? null));
  }
  for (const key of URL_KEYS) {
    const a = urlKey(from?.passJson, key);
    const b = urlKey(to.passJson, key);
    if (a !== b) out.push(make(key === 'appLaunchURL' ? 'App URL' : key, a, b));
  }
  const bindings: LinkChange[] = [];
  const bFrom = bindingsOf(from);
  const bTo = bindingsOf(to);
  for (const label of new Set([...bFrom.keys(), ...bTo.keys()])) {
    const a = bFrom.get(label) ?? null;
    const b = bTo.get(label) ?? null;
    if (a !== b) bindings.push(make(label, a, b));
  }
  // The most telling rows first: a host the template did not link before, then bindings, then the rest.
  const newHost = (c: LinkChange) => {
    const h = hostOf(c.to);
    return h !== null && !oldHosts.has(h);
  };
  return [...out.filter(newHost), ...bindings, ...out.filter((c) => !newHost(c))];
}
