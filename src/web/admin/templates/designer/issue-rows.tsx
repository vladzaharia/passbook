import { CircleAlert, TriangleAlert } from 'lucide-react';
import type { ValidationIssue } from '@/passkit/types.ts';
import { issueWords } from '@/shared/copy/issues.ts';
import { type Selection, sectionLabel } from '@/shared/designer-ops/doc.ts';
import type { Op } from '@/shared/designer-ops/types.ts';
import { Button } from '../../../ui/index.ts';
import { useDesigner } from './context.tsx';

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
        const body = (
          <>
            <Icon
              aria-hidden
              className={
                row.severity === 'error'
                  ? 'size-4 shrink-0 text-danger'
                  : 'size-4 shrink-0 text-warning'
              }
            />
            <span className="min-w-0 flex-1">
              <span className="block text-sm text-fg-strong">
                {row.issue ? issueWords(row.issue) : row.message}
              </span>
              {row.target ? (
                <span className="text-xs text-fg-muted">
                  {sectionLabel(row.target.section)}
                  {row.target.key && row.target.section !== 'access' ? `: ${row.target.key}` : ''}
                </span>
              ) : row.managed ? (
                <span className="text-xs text-fg-muted">Set by PassBook</span>
              ) : null}
            </span>
          </>
        );
        return (
          <li key={row.id}>
            {row.target ? (
              <button
                type="button"
                className="dz-issue"
                onClick={() => focusTarget(row.target as Selection)}
              >
                {body}
              </button>
            ) : (
              <div className="dz-issue" data-static>
                {body}
              </div>
            )}
            {row.fix ? (
              <Button size="sm" variant="outline" onClick={() => edit((row.fix as { op: Op }).op)}>
                {row.fix.label}
              </Button>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
