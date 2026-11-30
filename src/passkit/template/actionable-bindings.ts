import type { Json } from '../types.ts';
import {
  canonicalTargets,
  isRec,
  type Slot,
  type SlotTarget,
  strictTargets,
} from './actionable-canon.ts';
import { ExprError, evaluate, exprReferences } from './expr.ts';

/** Renderings tried per binding; past this the gate falls back to the binding's shape. */
const MAX_RENDERS = 64;
const BARE = /^\{\{\s*[\w.[\]\s-]+\}\}$/;
const KEYED = /\[\s*([\w-]+)\s*\]/g;
/** A free input renders as this word, then as a hole that reads as one character: `{{a}}.evil.com` is a domain. */
const FREE = 'q9free9q';

type Rec = Record<string, unknown>;
type Values = Json[];

function keysOf(node: unknown, out: Set<string>): void {
  if (!isRec(node)) return;
  for (const [k, v] of Object.entries(node)) {
    out.add(k);
    keysOf(v, out);
  }
}

/**
 * Values an input can take from the manifest alone: default, const, enum, examples, the sample, and
 * for an input used as a lookup key every lookup key. Null when the input is an object or array.
 */
function inputValues(spec: unknown, sample: unknown, keys: string[]): Values | null {
  const listed = (v: unknown) => (Array.isArray(v) ? (v as Json[]) : []);
  if (isRec(spec) && ('properties' in spec || 'items' in spec)) return null;
  if (isRec(spec) && (spec.type === 'object' || spec.type === 'array')) return null;
  const s = isRec(spec) ? spec : {};
  const all = [s.default, s.const, ...listed(s.enum), ...listed(s.examples), sample, ...keys];
  const seen = new Map<string, Json>();
  for (const v of all) if (v !== undefined) seen.set(JSON.stringify(v), v as Json);
  return seen.size > 0 ? [...seen.values()] : [FREE];
}

const text = (v: Json | undefined) =>
  (v === undefined || v === null
    ? ''
    : typeof v === 'object'
      ? JSON.stringify(v)
      : String(v)
  ).replace(new RegExp(FREE, 'gi'), '{{}}');

/** The expression rendered with every combination of candidate values, or null when that is unbounded. */
function renderings(expr: string, manifest: Rec): string[] | null {
  const props =
    isRec(manifest.inputs) && isRec(manifest.inputs.properties) ? manifest.inputs.properties : {};
  const sample = isRec(manifest.sample) ? manifest.sample : {};
  const lookups = (isRec(manifest.lookups) ? manifest.lookups : {}) as Record<
    string,
    Record<string, Record<string, Json>>
  >;
  const lookupKeys = new Set<string>();
  keysOf(lookups, lookupKeys);
  const keyed = new Set([...expr.matchAll(KEYED)].map((m) => m[1]));
  const passIsInput = Object.hasOwn(props, 'pass');
  try {
    const names = new Set(exprReferences(expr).inputs);
    if (passIsInput && /\{\{\s*pass\b/.test(expr)) names.add('pass');
    const axes: [string, Values][] = [];
    let total = 1;
    for (const n of names) {
      const v = inputValues(props[n], sample[n], keyed.has(n) ? [...lookupKeys] : []);
      total *= v ? v.length : Number.POSITIVE_INFINITY;
      if (!v || total > MAX_RENDERS) return null;
      axes.push([n, v]);
    }
    const out: string[] = [];
    const go = (i: number, input: Record<string, Json>) => {
      const axis = axes[i];
      if (!axis) {
        out.push(text(evaluate(expr, { input, lookups, pass: {}, passIsInput })));
        return;
      }
      for (const v of axis[1]) go(i + 1, { ...input, [axis[0]]: v });
    };
    go(0, {});
    return out;
  } catch (error) {
    if (error instanceof ExprError) return null;
    throw error;
  }
}

/** A word with an interpolation that could build a target: `{{a}}://x`, `{{a}}.com`, `{{a}}{{b}}`. */
function nearInterpolation(expr: string): boolean {
  for (const word of expr.replace(/\{\{[^}]*\}\}/g, '{{}}').split(/\s+/)) {
    const holes = word.split('{{}}').length - 1;
    if (holes === 0) continue;
    const w = word.replaceAll('{{}}', 'x');
    if (holes > 1 || /[:@]|\/\/|www/i.test(w) || /[\w-]\.\w/.test(w)) return true;
  }
  return false;
}

/**
 * Targets of an interpolated binding. Every rendering counts in the binding's slot. A barcode or action
 * binding is itself a target unless it is a bare `{{name}}` that renders no target; a binding that
 * cannot be rendered in full is one when it is a barcode or action, or text near an interpolation.
 */
export function bindingTargets(manifest: Rec, expr: string, slot: Slot, out: SlotTarget[]): void {
  if (!expr.includes('{{')) return;
  const find = slot === 'text' ? canonicalTargets : strictTargets;
  const renders = renderings(expr, manifest);
  if (renders) {
    let found = false;
    for (const r of renders)
      for (const target of find(r)) {
        found = true;
        out.push({ target, slot });
      }
    if (slot !== 'text' && (found || !BARE.test(expr)))
      out.push({ target: expr, slot, id: `${slot}|${expr}` });
    return;
  }
  if (slot === 'text' && !nearInterpolation(expr)) return;
  const shape = JSON.stringify([manifest.inputs, manifest.sample, manifest.lookups]);
  out.push({ target: expr, slot, id: `${slot}|${expr}|${shape}` });
}
