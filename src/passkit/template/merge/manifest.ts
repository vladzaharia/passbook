import type { Json } from '../../types.ts';
import { byId, listOf, orderedMapOf } from './list.ts';
import {
  canon,
  container,
  isObj,
  labeled,
  leaf,
  mapOf,
  part,
  type Rule,
  spliceOrder,
  type V,
} from './map.ts';
import { scanRule } from './scan.ts';
import { setOf } from './set.ts';
import type { Cx } from './types.ts';

type Obj = Record<string, Json>;
const bindingTarget = (b: Json) => (isObj(b) ? canon(b.to) : canon(b));
const behaviorUse = (b: Json) => (isObj(b) && typeof b.use === 'string' ? b.use : canon(b));

/** Several top-level keys share a part; their conflict paths start with the key. */
const under =
  (key: string, rule: Rule): Rule =>
  (cx, path, b, o, t) =>
    rule(cx, [...path, key], b, o, t);

const c = container;
const set = c(setOf, []);
const walletTarget = c(mapOf({ omit: set, images: c(mapOf()) }));

/** The §2.3 manifest rows: top-level key, its part, and its rule. */
const MANIFEST: Record<string, Rule> = {
  // manifest.meta
  description: part('manifest.meta', under('description', leaf)),
  requires: part('manifest.meta', under('requires', c(mapOf({ styles: set })))),
  messaging: part('manifest.meta', under('messaging', leaf)),
  externalId: part('manifest.meta', under('externalId', leaf)),
  email: part('manifest.meta', under('email', leaf)),
  channels: part('manifest.meta', under('channels', c(mapOf()))),
  brand: part('manifest.meta', under('brand', c(mapOf()))),
  // inputs: by name in form order; `enum` and `x-enumLabels` are one unit; `required` is a set.
  inputs: part(
    'inputs',
    c(
      mapOf({
        properties: c(orderedMapOf(mapOf({}, leaf, [['enum', 'x-enumLabels']]))),
        required: set,
      }),
    ),
  ),
  sample: part('sample', c(mapOf())),
  lookups: part('lookups', c(mapOf({}, mapOf({}, mapOf())))),
  // bindings: by target and n-th with that target; order matters because later bindings win.
  bindings: part('bindings', c(listOf(bindingTarget, mapOf(), true), [])),
  display: part('display', c(mapOf({ search: set, aliases: set }))),
  behaviors: part('behaviors', c(listOf(behaviorUse, mapOf({ config: mapOf() }), true), [])),
  previewOnlyAssets: part('previewOnlyAssets', set),
  scan: scanRule,
  nfc: part('nfc', c(mapOf())),
  // stamps: the goal and `keepReady` move together.
  stamps: part('stamps', c(mapOf({ art: c(mapOf()) }, leaf, [['goal', 'keepReady']]))),
  // counters: by id; each one's input and size move together, art per key.
  counters: part('counters', c(mapOf({}, mapOf({ art: c(mapOf()) }, leaf, [['input', 'size']])))),
  wallets: part(
    'wallets',
    c(mapOf({ roles: c(mapOf()), required: set, google: walletTarget, samsung: walletTarget })),
  ),
};

// One unit: a design, its slot edits, its faces, punch and back make sense only together.
const DESIGN_GROUP = ['design', 'custom', 'faces', 'punch'];
const count = (n: number, noun: string) => (n === 1 ? `1 ${noun}` : `${n} ${noun}s`);
/** A design group in a few words, for a conflict row: `ticket-stub, 2 slot edits, punch`. */
function designText(v: V): string {
  if (!isObj(v)) return 'none';
  const slots = isObj(v.custom) && isObj(v.custom.slots) ? Object.keys(v.custom.slots).length : 0;
  const parts = [
    typeof v.design === 'string' ? v.design : 'default design',
    ...(slots ? [count(slots, 'slot edit')] : []),
    ...(typeof v.faces === 'string' ? [`${v.faces} only`] : []),
    ...(v.punch ? ['punch'] : []),
  ];
  return parts.join(', ');
}
/** A block merges per field only while its kind agrees on every side; otherwise it is atomic. */
const blockFields = mapOf();
const kindOf = (v: V) => (isObj(v) ? v.kind : undefined);
const blockItem: Rule = (cx, path, b, o, t) =>
  kindOf(o) === kindOf(t) && (b === undefined || kindOf(b) === kindOf(o))
    ? blockFields(cx, path, b, o, t)
    : leaf(cx, path, b, o, t);
/** Paper: the field list is a set; size, barcode, terms and holder move per key. */
MANIFEST.paper = part(
  'paper',
  c(
    mapOf(
      {
        fields: set,
        [DESIGN_GROUP.join('+')]: labeled('Print design', designText),
        // Per region: blocks by id, the removed ids as a set, `base` the design's own list it was cut from.
        blocks: c(
          mapOf({
            regions: c(
              mapOf(
                {},
                c(mapOf({ blocks: c(listOf(byId, blockItem), []), removed: set, base: leaf })),
              ),
            ),
          }),
        ),
      },
      undefined,
      [DESIGN_GROUP],
    ),
  ),
);

/** The manifest keys with a row of their own; the rest merge as one atomic value per key. */
export const RULED_KEYS = Object.keys(MANIFEST);

const other: Rule = part('manifest.meta', leaf);
const ours: Rule = (_cx, _path, _b, o) => o;

/** `name` is the fork's own. Keys outside the table merge atomically by key. */
export function mergeManifest(cx: Cx, b: unknown, o: unknown, t: unknown): Json {
  const [mb, mo, mt] = [b, o, t].map((v) => (isObj(v as Json) ? v : {})) as [Obj, Obj, Obj];
  const keys = new Set([...Object.keys(mo), ...Object.keys(mt), ...Object.keys(mb)]);
  const merged = new Map<string, Json>();
  for (const k of keys) {
    const rule = k === 'name' ? ours : (MANIFEST[k] ?? under(k, other));
    const v = rule(cx, [], mb[k], mo[k], mt[k]);
    if (v !== undefined) merged.set(k, v);
  }
  const order = spliceOrder(Object.keys(mo), Object.keys(mt), new Set(merged.keys()));
  return Object.fromEntries(order.map((k) => [k, merged.get(k) as Json]));
}
