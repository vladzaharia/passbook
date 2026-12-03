import { CircleAlert, TriangleAlert } from 'lucide-react';
import { paperManifestIssues } from '@/passkit/template/paper.ts';
import type { PassJson, TemplateManifest } from '@/passkit/types.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import { IssueShell } from './issue-shell.tsx';

const issuesOf = (
  manifest: Record<string, unknown>,
  passJson: Record<string, unknown> | null | undefined,
) =>
  paperManifestIssues(manifest as unknown as TemplateManifest, {
    ...(passJson ? { passJson: passJson as unknown as PassJson } : {}),
  });

export type Found = ReturnType<typeof issuesOf>[number];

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
  labelOf,
  onPick,
  onTarget,
}: {
  manifest: Record<string, unknown>;
  passJson: Record<string, unknown> | null | undefined;
  /** The block as people read it: its kind and what it holds. */
  labelOf?: (id: string) => string | undefined;
  /** A block issue was picked: show the block. */
  onPick?: (id: string) => void;
  /** An issue about the design, a fixed slot or a setting was picked: show its row. */
  onTarget?: (issue: Found) => void;
}) {
  const issues = issuesOf(manifest, passJson);
  if (issues.length === 0) return null;
  return (
    <ul className="grid gap-1" data-testid="print-issues" aria-label={COPY.issuesLabel}>
      {issues.map((i) => {
        const id = blockOf(i);
        const label = id ? labelOf?.(id) : undefined;
        const Icon = i.severity === 'error' ? CircleAlert : TriangleAlert;
        const words = id && label ? i.message.split(id).join(label) : i.message;
        return (
          <IssueShell
            key={`${i.code}:${i.path}`}
            icon={
              <Icon
                aria-hidden
                className={`size-4 shrink-0 ${i.severity === 'error' ? 'text-danger' : 'text-warning'}`}
              />
            }
            title={<span className="text-fg-strong">{words}</span>}
            sub={null}
            fix={null}
            onClick={id && onPick ? () => onPick(id) : onTarget ? () => onTarget(i) : undefined}
          />
        );
      })}
    </ul>
  );
}
