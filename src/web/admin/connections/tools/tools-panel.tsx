import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useToolMode } from '../../../lib/tool-api.tsx';
import { Button } from '../../../ui/button.tsx';
import { StateView } from '../../../ui/index.ts';
import { SegmentedControl } from '../../../ui/segmented-control.tsx';
import { Select } from '../../../ui/select.tsx';
import { useConnectionToolsApi } from './api.ts';
import { LinksOps } from './links-ops.tsx';
import { OAuthMock } from './oauth-mock.tsx';
import { Replay } from './replay.tsx';
import { SampleWebhook } from './sample-webhook.tsx';

const TABS = [
  { value: 'sample', label: 'Sample webhook' },
  { value: 'links', label: 'Links and ops' },
  { value: 'replay', label: 'Replay' },
  { value: 'oauth', label: 'OAuth mock' },
] as const;
type Tab = (typeof TABS)[number]['value'];

/** A Live context never runs these: the tools send test traffic. */
export function LiveRefused({ onTest }: { onTest?: (() => void) | undefined }) {
  return (
    <StateView
      title="Test only"
      action={
        onTest ? (
          <Button variant="outline" onClick={onTest}>
            Switch to Test
          </Button>
        ) : undefined
      }
    />
  );
}

/**
 * The connection tools, one implementation for the Workbench and admin (they differ only in the
 * client and mode the tool scope pins). A Live scope refuses.
 */
export function ConnectionTools({
  orgId,
  onSwitchToTest,
}: {
  orgId: string;
  onSwitchToTest?: () => void;
}) {
  const mode = useToolMode();
  const api = useConnectionToolsApi();
  const [tab, setTab] = useState<Tab>('sample');
  const [picked, setPicked] = useState<string>();
  const list = useQuery({
    queryKey: ['connection-tools', 'connections', orgId, ...api.key],
    queryFn: () => api.connections(orgId),
    enabled: mode === 'test',
  });
  if (mode !== 'test') return <LiveRefused onTest={onSwitchToTest} />;
  const items = list.data?.items ?? [];
  if (list.isError) return <StateView title="Could not load connections" />;
  if (list.isSuccess && items.length === 0) return <StateView title="No test connections" />;
  const current = items.find((c) => c.id === picked) ?? items[0];
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <Select
          label="Connection"
          value={current?.id}
          onValueChange={setPicked}
          options={items.map((c) => ({ value: c.id, label: c.name }))}
        />
        <SegmentedControl label="Tool" options={TABS} value={tab} onValueChange={setTab} />
      </div>
      {current ? (
        <>
          {tab === 'sample' && <SampleWebhook id={current.id} />}
          {tab === 'links' && <LinksOps id={current.id} />}
          {tab === 'replay' && <Replay id={current.id} />}
          {tab === 'oauth' && <OAuthMock id={current.id} />}
        </>
      ) : null}
    </div>
  );
}
