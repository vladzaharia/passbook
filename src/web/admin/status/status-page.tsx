import { useState } from 'react';
import { STEP_UP_ACTIONS } from '@/shared/copy/step-up-actions.ts';
import { useSession } from '@/web/lib/session.ts';
import { isStepUp, requestStepUp } from '@/web/lib/step-up.ts';
import { Card, CardHeader, PageHeader, SkeletonRows, StateView, toast } from '@/web/ui/index.ts';
import { QueryFailed } from '@/web/ui/query-failed.tsx';
import { useOrgList } from '../orgs/queries.ts';
import { ComponentRow } from './component-row.tsx';
import { dataItems } from './data-items.ts';
import { groupComponents, problems, splitColumns } from './groups.ts';
import { OpenIncidentsLine } from './open-incidents-line.tsx';
import { sortBySeverity, useRecheck, useSendTestAlert, useStatus } from './queries.ts';
import { Summary } from './summary.tsx';
import { WorkflowRuns } from './workflow-runs.tsx';

export function StatusPage() {
  const status = useStatus();
  const recheck = useRecheck();
  const testAlert = useSendTestAlert();
  const { isAdmin } = useSession();
  const [checks, setChecks] = useState(0);
  const orgs = useOrgList();
  const orgName = (id: string | null) => orgs.data?.items.find((o) => o.id === id)?.name;
  const data = status.data;
  const checkedAt = Math.max(0, ...(data?.components.map((c) => c.checkedAt) ?? []));
  const onRecheck = () =>
    recheck.mutate(undefined, {
      onSuccess: () => setChecks((n) => n + 1),
      onError: (cause) => toast.error(cause, 'Could not recheck'),
    });
  const onTestAlert = () =>
    testAlert.mutate(undefined, {
      onSuccess: () => toast.success('Test alert sent'),
      onError: (cause) => {
        if (!isStepUp(cause)) return toast.error(cause, 'Could not send test alert');
        requestStepUp({
          label: STEP_UP_ACTIONS.testAlert.label,
          retry: { label: STEP_UP_ACTIONS.testAlert.retry, run: onTestAlert },
        });
      },
    });
  return (
    <>
      <PageHeader title="System status" />
      {status.isPending ? (
        <SkeletonRows label="Loading status" />
      ) : status.isError || !data ? (
        <QueryFailed error={status.error} subject="Status" onRetry={() => status.refetch()} />
      ) : (
        <div className="flex flex-col gap-6">
          <Summary
            components={data.components}
            checkedAt={checkedAt}
            checks={checks}
            rechecking={recheck.isPending}
            onRecheck={onRecheck}
            onTestAlert={isAdmin ? onTestAlert : undefined}
            testingAlert={testAlert.isPending}
          />
          <OpenIncidentsLine />
          <section aria-labelledby="dependencies-title" className="flex flex-col gap-3">
            <h2 id="dependencies-title" className="text-lg font-semibold text-fg-strong">
              Dependencies
            </h2>
            {data.components.length === 0 ? (
              <Card>
                <StateView size="inline" art="pulse" title="No components" />
              </Card>
            ) : (
              // Two columns at 1280 and up, split by row count so a card never changes sides.
              <div className="grid items-start gap-6 xl:grid-cols-2">
                {splitColumns(groupComponents(data.components)).map((column, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: always two columns
                  <div key={i} className="flex min-w-0 flex-col gap-6">
                    {column.map((g) => {
                      const bad = problems(g.items).length;
                      return (
                        <section key={g.id} aria-labelledby={`g-${g.id}`}>
                          <Card className="overflow-hidden">
                            <CardHeader
                              as="h3"
                              title={<span id={`g-${g.id}`}>{g.title}</span>}
                              actions={
                                bad > 0 ? (
                                  <span className="text-xs text-fg-muted">
                                    {bad} {bad === 1 ? 'needs' : 'need'} attention
                                  </span>
                                ) : null
                              }
                            />
                            <ul aria-label={g.title} className="divide-y divide-border">
                              {sortBySeverity(g.items).map((c) => (
                                <ComponentRow
                                  key={c.id}
                                  component={c}
                                  checkedAt={checkedAt}
                                  items={c.data ? dataItems(c.data, orgName) : []}
                                />
                              ))}
                            </ul>
                          </Card>
                        </section>
                      );
                    })}
                  </div>
                ))}
              </div>
            )}
          </section>
          <WorkflowRuns orgName={orgName} />
        </div>
      )}
    </>
  );
}
