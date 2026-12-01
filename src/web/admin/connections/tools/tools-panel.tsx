import { useState } from 'react';
import type { ToolDelivery } from '@/shared/contracts/workbench-connection-tools.ts';
import { useToolMode } from '../../../lib/tool-api.tsx';
import { Button } from '../../../ui/button.tsx';
import { StateView } from '../../../ui/index.ts';
import { SegmentedControl } from '../../../ui/segmented-control.tsx';
import { Select } from '../../../ui/select.tsx';
import { useConnectionToolsApi, useToolQuery } from './api.ts';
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
      title="Workbench works in Test only"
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
 * client and mode the tool scope pins). A Live scope refuses and calls nothing.
 */
export function ConnectionTools({
  orgId,
  timeZone = 'America/Los_Angeles',
  onSwitchToTest,
}: {
  orgId: string;
  timeZone?: string;
  onSwitchToTest?: () => void;
}) {
  const mode = useToolMode();
  const api = useConnectionToolsApi(orgId);
  const [tab, setTab] = useState<Tab>('sample');
  const [picked, setPicked] = useState<string>();
  const [deliveries, setDeliveries] = useState<ToolDelivery[]>([]);
  const list = useToolQuery('connections', '', orgId, () => api.connections(), mode === 'test');
  if (mode !== 'test') return <LiveRefused onTest={onSwitchToTest} />;
  const items = list.data?.items ?? [];
  if (list.isError) return <StateView title="Could not load connections" />;
  if (list.isSuccess && items.length === 0) return <StateView title="No connections" />;
  const current = items.find((c) => c.id === picked) ?? items[0];
  const add = (d: ToolDelivery) => setDeliveries((cur) => [d, ...cur].slice(0, 20));
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <Select
          label="Connection"
          value={current?.id ?? ''}
          onValueChange={setPicked}
          options={items.map((c) => ({ value: c.id, label: c.name }))}
        />
        <div className="max-w-full overflow-x-auto">
          <SegmentedControl label="Tool" options={TABS} value={tab} onValueChange={setTab} />
        </div>
      </div>
      <p className="text-sm text-fg-muted">Test mode. Times in {timeZone}</p>
      {current ? (
        <>
          {(tab === 'sample' || tab === 'replay') && !current.webhook && (
            <StateView title="No webhook on this connection" />
          )}
          {tab === 'oauth' && !current.oauth && <StateView title="No OAuth on this connection" />}
          {tab === 'sample' && current.webhook && (
            <SampleWebhook api={api} connection={current.id} timeZone={timeZone} onDelivery={add} />
          )}
          {tab === 'links' && <LinksOps api={api} connection={current.id} orgId={orgId} />}
          {tab === 'replay' && current.webhook && (
            <Replay
              api={api}
              deliveries={deliveries.filter((d) => d.connection === current.id)}
              timeZone={timeZone}
              onDelivery={add}
            />
          )}
          {tab === 'oauth' && current.oauth && (
            <OAuthMock api={api} connection={current.id} timeZone={timeZone} />
          )}
        </>
      ) : null}
    </div>
  );
}
