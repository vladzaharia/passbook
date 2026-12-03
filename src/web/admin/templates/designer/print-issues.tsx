import { paperManifestIssues } from '@/passkit/template/paper.ts';
import type { PassJson, TemplateManifest } from '@/passkit/types.ts';
import { Callout } from '../../../ui/index.ts';

const issuesOf = (
  manifest: Record<string, unknown>,
  passJson: Record<string, unknown> | null | undefined,
) =>
  paperManifestIssues(manifest as unknown as TemplateManifest, {
    ...(passJson ? { passJson: passJson as unknown as PassJson } : {}),
  });

type Found = ReturnType<typeof issuesOf>[number];

/** The block a fit, keep or cannot-print issue names, in `params.name`. */
export const blockOf = (i: Found): string | undefined =>
  i.code.startsWith('PAPER_BLOCK') && typeof i.params?.name === 'string'
    ? i.params.name
    : undefined;

/** The issues that name a block, for the outline to show on it. */
export const blockIssues = (
  manifest: Record<string, unknown>,
  passJson: Record<string, unknown> | null | undefined,
) => issuesOf(manifest, passJson).filter((i) => blockOf(i) !== undefined);

/** Problems with the print block, from the same `paperManifestIssues` the server runs on save. */
export function PrintIssues({
  manifest,
  passJson,
  skipBlocks,
}: {
  manifest: Record<string, unknown>;
  passJson: Record<string, unknown> | null | undefined;
  /** The outline shows the issues that name a block, on that block. */
  skipBlocks?: boolean;
}) {
  const issues = issuesOf(manifest, passJson).filter((i) => !(skipBlocks && blockOf(i)));
  if (issues.length === 0) return null;
  return (
    <div className="flex flex-col gap-2" data-testid="print-issues">
      {issues.map((i) => (
        <Callout key={`${i.code}:${i.path}`} tone={i.severity === 'error' ? 'danger' : 'warning'}>
          {i.message}
        </Callout>
      ))}
    </div>
  );
}
