import { AIRLINE_URL_KEYS, EVENT_URL_KEYS } from '../schema/constants.ts';
import { bindingTargets } from './actionable-bindings.ts';
import {
  canonicalTargets,
  isRec,
  OPAQUE,
  type Slot,
  type SlotTarget,
  strictTargets,
  strings,
} from './actionable-canon.ts';

export {
  canonicalTargets,
  OPAQUE,
  type Slot,
  type SlotTarget,
  UNSAFE,
} from './actionable-canon.ts';

/**
 * Keys that hold a link, email or phone number outside the named slots: an action. Properties of the
 * schema types marked `@tappable` must all be here (`url` is handled in `walk`, by its parent); the test
 * beside this file reads the marks, so a new link-type field fails it until it is classified.
 */
export const LINK_KEYS: ReadonlySet<string> = new Set([
  ...EVENT_URL_KEYS,
  ...AIRLINE_URL_KEYS,
  'appLaunchURL',
  'webServiceURL',
  'captiveTokenAuthURL',
  'venuePhoneNumber',
  // A remote image: Wallet fetches it, so a model-chosen host is a tracking pixel.
  'URL',
]);

function walk(node: unknown, out: SlotTarget[]): void {
  if (Array.isArray(node)) {
    for (const n of node) walk(n, out);
    return;
  }
  if (!isRec(node)) return;
  const push = (targets: string[], slot: Slot) => {
    for (const target of targets) out.push({ target, slot });
  };
  // An id a tap opens (a Messages for Business chat, a place): no URL, so it gates as opaque.
  const opaque = (id: unknown) => {
    if (typeof id === 'string' && id.trim())
      out.push({ target: `${OPAQUE}${id.trim()}`, slot: 'action' });
  };
  for (const [k, v] of Object.entries(node)) {
    if ((k === 'value' || k === 'attributedValue') && typeof v === 'string')
      push(canonicalTargets(v), 'text');
    else if (k === 'barcode' || k === 'barcodes') {
      for (const b of Array.isArray(v) ? v : [v])
        push(strictTargets(isRec(b) ? b.message : null), 'barcode');
    } else if (k === 'featuredActions' && Array.isArray(v)) {
      for (const a of v) {
        push(strictTargets(isRec(a) ? a.url : null), 'action');
        opaque(isRec(a) ? a.placeIdentifier : null);
      }
    } else if (k === 'sharing' && isRec(v)) {
      push(strictTargets(v.url), 'action');
      // The message sent with the pass: the recipient's Messages or Mail links anything in it.
      if (typeof v.text === 'string') push(canonicalTargets(v.text), 'action');
    } else if (k === 'businessChatIdentifier') opaque(v);
    else if (LINK_KEYS.has(k) && typeof v === 'string') push(strictTargets(v), 'action');
    else walk(v, out);
  }
}

const bindingSlot = (to: unknown): Slot => {
  if (!isRec(to)) return 'text';
  if ('barcode' in to) return 'barcode';
  if ('action' in to || 'pointer' in to) return 'action';
  return 'text';
};

/** Names a binding expression reads: the head of every `{{ name ... }}`. */
const refsOf = (expr: string) =>
  [...expr.matchAll(/\{\{\s*([A-Za-z_]\w*)/g)].map((m) => m[1] as string);

/**
 * Targets in a template manifest: binding exprs (literal parts, every rendering, and the binding itself
 * where it cannot be reduced), and every string of the inputs, sample and lookups, keys included. An
 * input a barcode or action binding reads carries that slot.
 */
function manifestTargets(manifest: unknown, out: SlotTarget[]): void {
  if (!isRec(manifest)) return;
  const props =
    isRec(manifest.inputs) && isRec(manifest.inputs.properties) ? manifest.inputs.properties : {};
  const slotOf = new Map<string, Slot>();
  const push = (strs: string[], slot: Slot, strict: boolean) => {
    for (const s of strs)
      for (const target of strict && slot !== 'text' ? strictTargets(s) : canonicalTargets(s))
        out.push({ target, slot });
  };
  for (const b of Array.isArray(manifest.bindings) ? manifest.bindings : []) {
    if (!isRec(b)) continue;
    const slot = bindingSlot(b.to);
    const strs: string[] = [];
    strings(b.value, strs);
    push(strs, slot, true);
    if (typeof b.value === 'string') bindingTargets(manifest, b.value, slot, out);
    if (slot !== 'text') for (const s of strs) for (const r of refsOf(s)) slotOf.set(r, slot);
  }
  for (const [name, spec] of Object.entries(props)) {
    const strs: string[] = [];
    strings(spec, strs);
    const slot = slotOf.get(name) ?? 'text';
    push(strs, slot, true);
    if (slot !== 'text') push(strs, 'text', false);
  }
  const rest: string[] = [];
  strings(manifest.lookups, rest);
  strings(manifest.sample, rest);
  push(rest, 'text', false);
  const lookupSlots = new Set([...slotOf.values()]);
  if (lookupSlots.size > 0 && rest.length > 0) {
    // A lookup a barcode or action binding reads can end up there; count it in that slot too.
    for (const s of lookupSlots) push(rest, s, true);
  }
}

/**
 * Every tappable target of a pass or draft, with the slot it sits in. Pass `manifest` to include the
 * template's bindings, input defaults and lookups, which render into the pass at issue.
 */
export function slotTargets(passJson: unknown, manifest?: unknown): SlotTarget[] {
  const out: SlotTarget[] = [];
  walk(passJson, out);
  manifestTargets(manifest, out);
  return out;
}

/**
 * Every tappable target a pass carries: URLs, emails and phone numbers in field values and
 * `attributedValue`, barcode messages and featured action urls (any scheme, `www.` or bare domain).
 * Canonical form: scheme, lowercased host, path without a trailing slash, `mailto:` and `tel:` for the
 * rest. A URL with userinfo or one that does not parse is `unsafe:<raw>`. Sorted, unique.
 */
export function actionableValues(passJson: unknown, manifest?: unknown): string[] {
  return [...new Set(slotTargets(passJson, manifest).map((s) => s.target))].sort();
}
