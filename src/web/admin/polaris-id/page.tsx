import { useNavigate, useSearch } from '@tanstack/react-router';
import { useCallback } from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/web/ui/index.ts';
import { useOperationParam } from '@/web/ui/operation/index.ts';
import { QueryFailed } from '@/web/ui/query-failed.tsx';
import { useIdpStatus } from '../idp/status-queries.ts';
import { ActivityTab } from './activity/activity-tab.tsx';
import { PAGE_COPY } from './copy.ts';
import { GroupsTab } from './groups/groups-tab.tsx';
import { PolarisHeader } from './header.tsx';
import { IdpOperation } from './idp-operation.tsx';
import { useIdpActions } from './idp-queries.ts';
import { Overview, OverviewSkeleton } from './overview/overview.tsx';
import { isUnavailable } from './setup/setup-queries.tsx';
import { SetupTab } from './setup/setup-tab.tsx';
import { AbsentState, isOutdated, pageStateOf, StateBanner } from './states.tsx';
import { SyncTab } from './sync/sync-tab.tsx';

export const POLARIS_TABS = ['overview', 'setup', 'groups', 'sync', 'activity'] as const;
export type PolarisTab = (typeof POLARIS_TABS)[number];

/**
 * Platform › Polaris ID: the binding's state, the sign-in app and sign-up policy, and a guided
 * Set up. Never empty: absent, unreachable, refused, paused and running each say so.
 */
export function PolarisIdPage({
  tab,
  onTab,
}: {
  tab: PolarisTab;
  onTab: (tab: PolarisTab) => void;
}) {
  const status = useIdpStatus();
  const { refresh } = useIdpActions();
  const [op, setOp] = useOperationParam();
  const close = useCallback(() => setOp(null), [setOp]);
  const data = status.data;
  const state = data ? pageStateOf(data, op !== null) : undefined;
  const header = <PolarisHeader status={data} state={state} busy={op !== null} onStarted={setOp} />;

  if (status.isError && isUnavailable(status.error))
    return (
      <>
        {header}
        <AbsentState />
      </>
    );
  if (status.isError)
    return (
      <>
        {header}
        <QueryFailed error={status.error} subject="Polaris ID" onRetry={() => status.refetch()} />
      </>
    );
  if (!data || !state)
    return (
      <>
        {header}
        <OverviewSkeleton />
      </>
    );
  if (state === 'absent')
    return (
      <>
        {header}
        <AbsentState />
      </>
    );

  const busy = op !== null;
  const issues = data.issues.length;
  return (
    <>
      {header}
      <div className="mb-6 empty:hidden">
        <StateBanner
          state={state}
          outdated={isOutdated(data)}
          onRetry={() => void status.refetch()}
        />
      </div>
      {op ? (
        <div className="mb-6">
          <IdpOperation id={op} onSucceeded={refresh} onClose={close} />
        </div>
      ) : null}
      <Tabs
        value={tab}
        onValueChange={(v) => onTab(v as PolarisTab)}
        className="flex flex-col gap-6"
      >
        <TabsList aria-label="Polaris ID">
          <TabsTrigger value="overview" label={PAGE_COPY.tabs.overview}>
            {PAGE_COPY.tabs.overview}
            {issues > 0 ? (
              <span className="ml-1.5 inline-flex min-w-5 justify-center rounded-full bg-warning/15 px-1.5 text-xs text-warning">
                {issues}
              </span>
            ) : null}
          </TabsTrigger>
          <TabsTrigger value="setup" label={PAGE_COPY.tabs.setup}>
            {PAGE_COPY.tabs.setup}
            <SetupDot status={data} />
          </TabsTrigger>
          <TabsTrigger value="groups" label={PAGE_COPY.tabs.groups}>
            {PAGE_COPY.tabs.groups}
          </TabsTrigger>
          <TabsTrigger value="sync" label={PAGE_COPY.tabs.sync}>
            {PAGE_COPY.tabs.sync}
          </TabsTrigger>
          <TabsTrigger value="activity" label={PAGE_COPY.tabs.activity}>
            {PAGE_COPY.tabs.activity}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="overview">
          <Overview status={data} checkedAt={status.dataUpdatedAt} onSetup={() => onTab('setup')} />
        </TabsContent>
        <TabsContent value="setup">
          <SetupTab status={data} busy={busy} onStarted={setOp} />
        </TabsContent>
        <TabsContent value="groups">
          <GroupsTab status={data} onSetup={() => onTab('setup')} />
        </TabsContent>
        <TabsContent value="sync">
          <SyncTab status={data} busy={busy} onStarted={setOp} />
        </TabsContent>
        <TabsContent value="activity">
          <ActivityTab status={data} />
        </TabsContent>
      </Tabs>
    </>
  );
}

/** A dot on the Set up tab while an issue is left that Set up fixes. */
function SetupDot({ status }: { status: NonNullable<ReturnType<typeof useIdpStatus>['data']> }) {
  const left = status.issues.some((i) => i.fix === 'setup') || status.setupBlock.length > 0;
  return left ? (
    <span
      role="img"
      aria-label="Needs set up"
      className="ml-1.5 inline-block size-1.5 rounded-full bg-warning align-middle"
    />
  ) : null;
}

/** Route glue: the tab lives in `?tab=`. */
export function PolarisIdRoute() {
  const search = useSearch({ from: '/admin/platform/polaris-id/' });
  const navigate = useNavigate({ from: '/admin/platform/polaris-id/' });
  return (
    <PolarisIdPage
      tab={search.tab}
      onTab={(tab) => void navigate({ search: (prev) => ({ ...prev, tab }), replace: true })}
    />
  );
}
