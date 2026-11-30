import { PassBuildError } from '../../../../passkit/build.ts';
import { isRec, strings } from '../../../../passkit/template/actionable-canon.ts';
import type { ResolvedTemplate } from '../../../../passkit/template/registry.ts';
import type { Personalization } from '../../../../passkit/types.ts';
import type { ServiceContext } from '../../../platform/service-context.ts';
import { previewPass } from '../../templates/build-check.ts';
import { introducedTargets } from './link-gate.ts';
import type { PassChange } from './repo-draft.ts';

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
 * The raw check: each field's old and new strings (object keys included) become a text (or, for an input a
 * barcode or action binding reads, a barcode) slot of a synthetic doc, so a lookalike host, userinfo or an
 * opaque payload all count as introduced. A value the pass already had is not new.
 */
function rawLinks(changes: PassChange[], memberText: string, manifest: unknown): string[] {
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

/** The template renders the input without signing (the pass build's own plan); a failed base is no base. */
function render(
  ctx: ServiceContext,
  template: ResolvedTemplate,
  input: Personalization,
  lenient: boolean,
): unknown {
  try {
    return previewPass(ctx.env, template, input, 'Organization', new Date(ctx.clock.now()))
      .passJson;
  } catch (error) {
    if (lenient && error instanceof PassBuildError) return {};
    throw error;
  }
}

/**
 * Tappable targets a pass input change adds that the member did not write. The gate runs on the rendered
 * pass.json, before and after (a path appended to a template's host, or a URL in an object key, only
 * shows up there), with the raw field strings as a second net. A render the template refuses throws
 * `PassBuildError`.
 */
export function passLinks(
  ctx: ServiceContext,
  template: ResolvedTemplate,
  base: Personalization,
  merged: Personalization,
  changes: PassChange[],
  memberText: string,
): string[] {
  const manifest = template.manifest;
  const after = render(ctx, template, merged, false);
  const before = render(ctx, template, base, true);
  const rendered = introducedTargets(before, after, memberText, {
    base: manifest,
    draft: manifest,
  });
  return [...new Set([...rendered, ...rawLinks(changes, memberText, manifest)])];
}
