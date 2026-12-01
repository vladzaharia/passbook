import { paperManifestIssues } from '@/passkit/template/paper.ts';
import type { PassJson, TemplateManifest } from '@/passkit/types.ts';
import { Callout } from '../../../ui/index.ts';

/** Problems with the print block, from the same `paperManifestIssues` the server runs on save. */
export function PrintIssues({
  manifest,
  passJson,
}: {
  manifest: Record<string, unknown>;
  passJson: Record<string, unknown> | null | undefined;
}) {
  const issues = paperManifestIssues(manifest as unknown as TemplateManifest, {
    ...(passJson ? { passJson: passJson as unknown as PassJson } : {}),
  });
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
