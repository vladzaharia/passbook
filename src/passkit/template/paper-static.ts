import { PRINT_DESIGNS } from '../../generated/print-designs.ts';
import type { TemplateManifest, ValidationIssue } from '../types.ts';
import { paperManifestIssues as issues } from './paper-issues.ts';

/** `paperManifestIssues` over every design, statically: for the Worker and tools, never the web. */
export function paperManifestIssues(
  manifest: TemplateManifest,
  options: Parameters<typeof issues>[1] = {},
): ValidationIssue[] {
  return issues(manifest, { ...options, designs: options.designs ?? PRINT_DESIGNS });
}
