import { CircleAlert, OctagonAlert } from 'lucide-react';
import type { CSSProperties } from 'react';
import { issueText } from '@/shared/copy/idp-platform.ts';
import { cn } from '@/web/lib/cn.ts';
import { Button, Card, CardBody, CardHeader, ListRows } from '@/web/ui/index.ts';
import { PAGE_COPY, RUNBOOK } from '../copy.ts';
import type { Status } from '../states.tsx';

type Issue = Status['issues'][number];

const textOf = (issue: Issue): string =>
  issue.code === 'binding_outdated' ? PAGE_COPY.banner.outdated : issueText(issue.code, issue.role);

export function IssueAction({
  issue,
  origin,
  onSetup,
}: {
  issue: Issue;
  origin: string | null;
  onSetup: () => void;
}) {
  if (issue.fix === 'setup')
    return (
      <Button size="sm" variant="outline" onClick={onSetup}>
        {PAGE_COPY.fix.setup}
      </Button>
    );
  const href = issue.fix === 'owner' ? origin : RUNBOOK.turnOn;
  if (!href) return null;
  return (
    <Button asChild size="sm" variant="outline">
      <a href={href} target="_blank" rel="noreferrer">
        {PAGE_COPY.fix[issue.fix]}
      </a>
    </Button>
  );
}

/** One row per issue: marker, the sentence with the role's label, and the one action that fixes it. */
export function IssuesCard({ status, onSetup }: { status: Status; onSetup: () => void }) {
  const issues = status.issues;
  return (
    <Card>
      <CardHeader title="Issues" />
      <CardBody>
        {issues.length === 0 ? (
          <p className="text-sm text-fg-muted">{PAGE_COPY.noIssues}</p>
        ) : (
          <ListRows label="Issues" className="wl-stagger">
            {issues.map((issue, n) => {
              const blocks = issue.severity === 'blocks_setup';
              const Icon = blocks ? OctagonAlert : CircleAlert;
              return (
                <li
                  key={`${issue.code}:${issue.role ?? ''}`}
                  className="flex min-h-11 items-center gap-3 py-2.5 first:pt-0 last:pb-0 max-sm:flex-wrap"
                  style={{ '--i': n } as CSSProperties}
                >
                  <Icon
                    aria-label={PAGE_COPY.severity[issue.severity]}
                    role="img"
                    className={cn('size-4 shrink-0', blocks ? 'text-danger' : 'text-warning')}
                  />
                  <span className="min-w-0 flex-1 text-sm text-fg">{textOf(issue)}</span>
                  <IssueAction issue={issue} origin={status.origin} onSetup={onSetup} />
                </li>
              );
            })}
          </ListRows>
        )}
      </CardBody>
    </Card>
  );
}
