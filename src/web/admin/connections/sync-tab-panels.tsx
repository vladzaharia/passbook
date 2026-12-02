import { TabsContent, TabsTrigger } from '../../ui/index.ts';
import { useConnector, useConnectorNames } from './api.ts';
import { ConflictsTab } from './conflicts-tab.tsx';
import { LinksTab } from './links-tab.tsx';
import { OutboundTab } from './outbound-tab.tsx';
import type { syncTabs } from './sync-capabilities.ts';

type Tabs = ReturnType<typeof syncTabs>;

/** Links, Outbound and Conflicts, each only where the connector declares it. A plain array: the phone select reads direct children. */
export function syncTabTriggers(tabs: Tabs) {
  return [
    tabs.links ? (
      <TabsTrigger key="links" value="links">
        Links
      </TabsTrigger>
    ) : null,
    tabs.outbound ? (
      <TabsTrigger key="outbound" value="outbound">
        Outbound
      </TabsTrigger>
    ) : null,
    tabs.conflicts ? (
      <TabsTrigger key="conflicts" value="conflicts">
        Conflicts
      </TabsTrigger>
    ) : null,
  ];
}

export function SyncTabPanels({
  tabs,
  c,
  canManage,
}: {
  tabs: Tabs;
  c: { id: string; orgId: string; connectorType: string; enabled: boolean; health: string };
  canManage: boolean;
}) {
  const source = useConnectorNames(c.orgId)(c.connectorType);
  const connectionId = c.id;
  const caps = useConnector(c.connectorType, c.orgId).data?.capabilities;
  const canDelete = Object.values(caps?.write.objects ?? {}).some((ops) => ops.includes('delete'));
  const paused = !c.enabled || c.health === 'paused' || c.health === 'disabled';
  return (
    <>
      {tabs.links ? (
        <TabsContent value="links">
          <LinksTab connectionId={connectionId} canManage={canManage} />
        </TabsContent>
      ) : null}
      {tabs.outbound ? (
        <TabsContent value="outbound">
          <OutboundTab
            connectionId={connectionId}
            canManage={canManage}
            canDelete={canDelete}
            paused={paused}
          />
        </TabsContent>
      ) : null}
      {tabs.conflicts ? (
        <TabsContent value="conflicts">
          <ConflictsTab connectionId={connectionId} canManage={canManage} source={source} />
        </TabsContent>
      ) : null}
    </>
  );
}
