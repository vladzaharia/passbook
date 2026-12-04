import type { PassJson, TemplateManifest, ValidationIssue } from '../types.ts';
import { artManifestSchema, POSTER } from './schema.ts';

/** Manifest-level checks for the `art` block: shape, style, input and the box inside the poster. */
export function artIssues(manifest: TemplateManifest, passJson?: PassJson): ValidationIssue[] {
  const block = manifest.art as unknown;
  if (block === undefined) return [];
  const error = (code: string, message: string, path = 'art'): ValidationIssue => ({
    severity: 'error',
    code,
    message,
    path,
  });
  const parsed = artManifestSchema.safeParse(block);
  if (!parsed.success)
    return parsed.error.issues.map((i) =>
      error('ART_BLOCK', `art: ${i.message}`, ['art', ...i.path].join('/')),
    );
  const issues: ValidationIssue[] = [];
  const art = parsed.data;
  const poster =
    passJson !== undefined &&
    (typeof passJson.posterGeneric === 'object' ||
      passJson.preferredStyleSchemes?.includes('posterEventTicket'));
  if (passJson && !poster) issues.push(error('ART_STYLE', 'Art needs a poster pass style.'));
  const props = manifest.inputs.properties as Record<string, unknown> | undefined;
  art.layers.forEach((layer, i) => {
    const at = `art/layers/${i}`;
    if (props && !(layer.fallback.input in props))
      issues.push(error('ART_INPUT', `${layer.fallback.input} is not an input.`, `${at}/fallback`));
    const { x, y, w, h } = layer.box;
    if (x < 0 || y < 0 || x + w > POSTER.w || y + h > POSTER.h)
      issues.push(error('ART_BOX', 'The layer box leaves the poster.', `${at}/box`));
  });
  return issues;
}
