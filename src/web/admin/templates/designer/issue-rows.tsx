import { CircleAlert, TriangleAlert } from 'lucide-react';
import type { ValidationIssue } from '@/passkit/types.ts';
import { issueWords } from '@/shared/copy/issues.ts';
import { type Selection, sectionLabel } from '@/shared/designer-ops/doc.ts';
import type { Op } from '@/shared/designer-ops/types.ts';
import { Button } from '../../../ui/index.ts';
import { useDesigner } from './context.tsx';
import { ISSUE_FIX, IssueShell } from './issue-shell.tsx';

export interface IssueRow {
  id: string;
  severity: 'error' | 'warning';
  /** The words of a local check; a dry-run issue carries `issue` and its words load with the rows. */
  message?: string;
  issue?: ValidationIssue;
  target: Selection | null;
  managed?: boolean;
  /** One click that resolves it. */
  fix?: { label: string; op: Op };
}

/** The issue rows with their words: loads with the first issue, so a clean draft never fetches the copy. */
export function IssueRows({ rows }: { rows: readonly IssueRow[] }) {
  const { focusTarget, edit } = useDesigner();
  return (
    <ul className="grid gap-1">
      {rows.map((row) => {
        const Icon = row.severity === 'error' ? CircleAlert : TriangleAlert;
        const target = row.target;
        return (
          <IssueShell
            key={row.id}
            icon={
              <Icon
                aria-hidden
                className={
                  row.severity === 'error'
                    ? 'size-4 shrink-0 text-danger'
                    : 'size-4 shrink-0 text-warning'
                }
              />
            }
            title={
              <span className="text-fg-strong">
                {row.issue ? issueWords(row.issue) : row.message}
              </span>
            }
            sub={
              target ? (
                <span className="text-fg-muted">
                  {sectionLabel(target.section)}
                  {target.key &&
                  target.section !== 'access' &&
                  target.section !== 'print-blocks' &&
                  target.section !== 'print-design'
                    ? `: ${target.key}`
                    : ''}
                </span>
              ) : row.managed ? (
                <span className="text-fg-muted">Set by PassBook</span>
              ) : null
            }
            fix={
              row.fix ? (
                <Button
                  size="sm"
                  variant="outline"
                  className={ISSUE_FIX}
                  onClick={() => edit((row.fix as { op: Op }).op)}
                >
                  {row.fix.label}
                </Button>
              ) : null
            }
            onClick={target ? () => focusTarget(target) : undefined}
          />
        );
      })}
    </ul>
  );
}
