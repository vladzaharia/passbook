import { AIRLINE_URL_KEYS, EVENT_URL_KEYS } from '../../../passkit/schema/constants.ts';
import { type Slot, slotTargets } from '../../../passkit/template/actionable.ts';
import type { PassJson } from '../../../passkit/types.ts';
import type { LinkChange } from '../../../shared/contracts/template-releases.ts';

const MAX_TEXT = 2000;
const clip = (s: string) => (s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT - 1)}…` : s);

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
  for (const { target, slot, id } of slotTargets(side.passJson, side.manifest)) {
    if (id) continue;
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

/** What each barcode and featured action binding reads, by slot. */
function bindingsOf(side: Side | null): Map<string, string> {
  const out = new Map<string, string>();
  const list =
    rec(side?.manifest) && Array.isArray(side.manifest.bindings) ? side.manifest.bindings : [];
  for (const b of list) {
    if (!rec(b) || !rec(b.to) || typeof b.value !== 'string') continue;
    if ('barcode' in b.to) out.set(`Barcode ${String(b.to.barcode)} reads`, b.value);
    else if ('action' in b.to)
      out.set(
        `Action ${String(b.to.action)} ${String(b.to.prop ?? '')} reads`.replace('  ', ' '),
        b.value,
      );
  }
  return out;
}

/** Top-level keys that hold a link, kept as the author wrote them. */
const URL_KEYS = ['appLaunchURL', 'webServiceURL', ...EVENT_URL_KEYS, ...AIRLINE_URL_KEYS] as const;
const urlKey = (pass: PassJson | undefined, key: string): string | null => {
  const v = (pass as Record<string, unknown> | undefined)?.[key];
  return typeof v === 'string' ? v : null;
};

const make = (label: string, from: string | null, to: string | null): LinkChange => ({
  label: clip(label),
  kind: from === null ? 'added' : to === null ? 'removed' : 'changed',
  from: from === null ? null : clip(from),
  to: to === null ? null : clip(to),
});

/** Every URL, email, phone number, URL barcode and featured action added, removed or changed, and every barcode or action binding that now reads something else. */
export function linkChanges(from: Side | null, to: Side): LinkChange[] {
  const before = targetsOf(from);
  const after = targetsOf(to);
  const out: LinkChange[] = [];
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
  const bFrom = bindingsOf(from);
  const bTo = bindingsOf(to);
  for (const label of new Set([...bFrom.keys(), ...bTo.keys()])) {
    const a = bFrom.get(label) ?? null;
    const b = bTo.get(label) ?? null;
    if (a !== b) out.push(make(label, a, b));
  }
  return out;
}
