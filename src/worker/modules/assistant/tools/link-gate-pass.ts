import { introducedTargets } from './link-gate.ts';
import type { PassChange } from './repo-draft.ts';

const isRec = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function strings(v: unknown, out: string[]): void {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) for (const x of v) strings(x, out);
  else if (isRec(v)) for (const x of Object.values(v)) strings(x, out);
}

/** Names a binding expression reads: the head of every `{{ name ... }}`. */
const refsOf = (expr: string) =>
  [...expr.matchAll(/\{\{\s*([A-Za-z_]\w*)/g)].map((m) => m[1] as string);

/** The inputs a barcode or action binding reads: a link there is held to the strict rule. */
function strictInputs(manifest: unknown): Set<string> {
  const out = new Set<string>();
  const bindings = isRec(manifest) && Array.isArray(manifest.bindings) ? manifest.bindings : [];
  for (const b of bindings) {
    if (!isRec(b) || !isRec(b.to) || !('barcode' in b.to || 'action' in b.to || 'pointer' in b.to))
      continue;
    const strs: string[] = [];
    strings(b.value, strs);
    for (const s of strs) for (const r of refsOf(s)) out.add(r);
  }
  return out;
}

/**
 * Tappable targets a pass input change adds that the member did not write. The gate is the template
 * one: each field's old and new strings become a text (or, for an input a barcode or action binding
 * reads, a barcode) slot of a synthetic doc, so a lookalike host, userinfo or an opaque payload all
 * count as introduced. A value the pass already had is not new.
 */
export function passLinks(changes: PassChange[], memberText: string, manifest: unknown): string[] {
  const strict = strictInputs(manifest);
  const doc = (pick: (c: PassChange) => unknown) => {
    const fields: Array<{ value: string }> = [];
    const codes: Array<{ message: string }> = [];
    for (const c of changes) {
      const strs: string[] = [];
      strings(pick(c), strs);
      for (const s of strs) {
        if (strict.has(c.field)) codes.push({ message: s });
        else fields.push({ value: s });
      }
    }
    return { fields, barcodes: codes };
  };
  return introducedTargets(
    doc((c) => c.before),
    doc((c) => c.after),
    memberText,
  );
}
