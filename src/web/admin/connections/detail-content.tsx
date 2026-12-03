import { useNavigate } from '@tanstack/react-router';
import { Pause, Play } from 'lucide-react';
import { useState } from 'react';
import type { z } from 'zod';
import type { ConnectionDetailSchema } from '@/shared/contracts/connections.ts';
import { ACTION_ICON } from '../../lib/action-icons.ts';
import { deleteConfirm } from '../../lib/confirms.ts';
import { connectorIcon } from '../../lib/connector-icons.ts';
import { ENTITY } from '../../lib/entities.ts';
import { formatDateTime } from '../../lib/format.ts';
import { useMode } from '../../lib/mode.ts';
import { useOrgOptions } from '../../lib/search.ts';
import { CreatedCallout, useCreated } from '../../ui/created-callout.tsx';
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  CountLink,
  DropdownMenuItem,
  KeyValue,
  MoreMenu,
  PageHeader,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  TwoPane,
  TypedConfirmDialog,
  toast,
} from '../../ui/index.ts';
import { confirmWord } from '../../ui/typed-confirm-dialog.tsx';
import { useConnectionActions, useConnector, useConnectorNames } from './api.ts';
import { AwaitingCard } from './awaiting-card.tsx';
import { ConfigTab } from './config-tab.tsx';
import { useDetailTab } from './detail-tab.ts';
import { SettingsTab } from './detail-tabs.tsx';
import { FileTab } from './files/file-tab.tsx';
import { HealthPill } from './health.tsx';
import { HealthPanel } from './health-panel.tsx';
import { sourceLine } from './labels.ts';
import { MappingTab } from './mapping-tab.tsx';
import { OAuthStatus } from './oauth-connect.tsx';
import type { ConnectionDetailSearch } from './search.ts';
import { useConnectionSetup } from './setup-api.ts';
import { heldSecret } from './setup-handoff.ts';
import { syncTabs } from './sync-capabilities.ts';
import { runSync, SyncOperation } from './sync-operation.tsx';
import { SyncTabPanels, syncTabTriggers } from './sync-tab-panels.tsx';
import { type TestOutcome, TestResult } from './test-result.tsx';
import { useDetailTab } from './use-detail-tab.ts';
import { WebhookPanel } from './webhook.tsx';
import { WebhookFailures } from './webhook-failures.tsx';
import { ZapsTab } from './zaps-tab.tsx';

export function ConnectionDetail({
  c,
  connectionId,
  canManage,
  search,
}: {
  c: z.infer<typeof ConnectionDetailSchema>;
  connectionId: string;
  canManage: boolean;
  search: ConnectionDetailSearch;
}) {
  const navigate = useNavigate();
  const live = useMode() === 'live';
  const actions = useConnectionActions(connectionId);
  const orgs = useOrgOptions();
  const [del, setDel] = useState(false);
  const [test, setTest] = useState<TestOutcome>();
  const [syncing, setSyncing] = useState<string | null>(null);
  const created = useCreated(`connection:${connectionId}`);
  const connector = useConnector(c.connectorType, c.orgId);
  const connectorName = useConnectorNames(c.orgId);
  const crumbs = [{ label: 'Connections', to: '/admin/connections' }, { label: c.name }];
  const caps = connector.data?.capabilities;
  // Until the connector loads, fall back to the mode.
  const showWebhook = caps ? caps.webhook : c.mode === 'webhook' || c.mode === 'hybrid';
  const showFile = caps?.upload === true;
  const showZaps = c.connectorType === 'zapier';
  const syncTab = syncTabs(caps);
  const sender = connector.data?.recipes.find((r) => r.id === c.config.recipe);
  // Only a sender's own secret is checked for its look; the guide says how.
  const guide = useConnectionSetup(showWebhook && sender?.pasteSecret ? c.id : undefined);
  const canSync = caps ? caps.poll || caps.snapshot || caps.upload : c.mode !== 'webhook';
  const [tab, setTab] = useDetailTab(search, {
    webhook: showWebhook,
    file: showFile,
    zaps: showZaps,
    ...syncTab,
  });
  const Icon = connectorIcon(c.connectorType);
  const orgName = orgs.data?.items.find((o) => o.id === c.orgId)?.name ?? '—';
  async function runTest() {
    if (!canManage) return;
    try {
      setTest({ kind: 'result', result: await actions.test.mutateAsync(), at: Date.now() });
    } catch (error) {
      setTest({ kind: 'error', error, at: Date.now() });
    }
  }
  const sync = () => canManage && void runSync(actions.sync.mutateAsync, connectionId, setSyncing);
  const sample = test?.kind === 'result' ? test.result.sample : undefined;

  return (
    <>
      <PageHeader
        title={c.name}
        breadcrumbs={crumbs}
        meta={
          <>
            <HealthPill health={c.enabled ? c.health : 'disabled'} />
            <span className="inline-flex items-center gap-1.5">
              <Icon aria-hidden className="size-4" />
              {sourceLine(connectorName(c.connectorType), c.mode)}
            </span>
            <TestResult outcome={test} className="max-lg:w-full lg:max-w-md" />
          </>
        }
        actions={
          canManage ? (
            <>
              <Button
                variant="outline"
                busy="pulse"
                loading={actions.test.isPending}
                iconStart={<ACTION_ICON.test aria-hidden />}
                onClick={() => void runTest()}
              >
                Test
              </Button>
              {canSync ? (
                <Button
                  variant="outline"
                  busy="spin"
                  loading={actions.sync.isPending}
                  disabled={!c.enabled}
                  iconStart={<ACTION_ICON.refresh aria-hidden />}
                  onClick={() => void sync()}
                >
                  Sync now
                </Button>
              ) : null}
              <MoreMenu>
                <DropdownMenuItem
                  onSelect={() =>
                    actions.update
                      .mutateAsync({ enabled: !c.enabled })
                      .then(() =>
                        toast.success(c.enabled ? 'Connection disabled' : 'Connection enabled'),
                      )
                      .catch((error: unknown) =>
                        toast.error(error, c.enabled ? 'Could not disable' : 'Could not enable'),
                      )
                  }
                >
                  {c.enabled ? <Pause aria-hidden /> : <Play aria-hidden />}
                  {c.enabled ? 'Disable' : 'Enable'}
                </DropdownMenuItem>
                <DropdownMenuItem destructive onSelect={() => setDel(true)}>
                  <ACTION_ICON.delete aria-hidden />
                  Delete
                </DropdownMenuItem>
              </MoreMenu>
            </>
          ) : undefined
        }
      />
      <SyncOperation orgId={c.orgId} startedId={syncing} onClear={() => setSyncing(null)} />
      <OAuthStatus connection={c} canManage={canManage} result={search.oauth} />
      {created.shown && canManage ? (
        <div className="mb-6">
          <CreatedCallout
            title="Connection created"
            onDismiss={created.dismiss}
            actions={
              <>
                <Button
                  size="sm"
                  busy="pulse"
                  loading={actions.test.isPending}
                  iconStart={<ACTION_ICON.test aria-hidden />}
                  onClick={() => void runTest()}
                >
                  Test
                </Button>
                {canSync && c.enabled ? (
                  <Button
                    size="sm"
                    variant="outline"
                    busy="spin"
                    loading={actions.sync.isPending}
                    iconStart={<ACTION_ICON.refresh aria-hidden />}
                    onClick={() => void sync()}
                  >
                    Sync now
                  </Button>
                ) : null}
                {showWebhook ? (
                  <Button size="sm" variant="ghost" onClick={() => setTab('webhook')}>
                    Webhook
                  </Button>
                ) : null}
              </>
            }
          />
        </div>
      ) : null}
      <TwoPane
        aside={
          <Card>
            <CardHeader title="Overview" />
            <CardBody>
              <KeyValue
                items={[
                  {
                    label: 'Passes',
                    value: (
                      <CountLink
                        count={c.metrics.passCount}
                        noun={['pass', 'passes']}
                        icon={ENTITY.pass.icon}
                        to="/admin/passes"
                        search={{ connectionId: c.id }}
                      />
                    ),
                  },
                  { label: 'Organization', value: orgName },
                  { label: 'Creates passes', value: c.autoCreate ? 'On' : 'Off' },
                  { label: 'Created', value: formatDateTime(c.createdAt) },
                ]}
              />
            </CardBody>
          </Card>
        }
      >
        <Tabs value={tab} onValueChange={setTab} className="min-w-0">
          <TabsList aria-label="Connection sections">
            {showFile ? <TabsTrigger value="file">File</TabsTrigger> : null}
            {showZaps ? <TabsTrigger value="zaps">Zaps</TabsTrigger> : null}
            <TabsTrigger value="health">Health</TabsTrigger>
            <TabsTrigger value="mapping">Mapping</TabsTrigger>
            <TabsTrigger value="config">Configuration</TabsTrigger>
            <TabsTrigger value="settings">Lifecycle</TabsTrigger>
            {showWebhook ? <TabsTrigger value="webhook">Webhook</TabsTrigger> : null}
            {syncTabTriggers(syncTab)}
          </TabsList>
          {showFile ? (
            <TabsContent value="file">
              <FileTab
                connectionId={connectionId}
                onMissing={c.onMissing}
                canManage={canManage}
                enabled={c.enabled}
                runs={c.runs}
              />
            </TabsContent>
          ) : null}
          {showZaps ? (
            <TabsContent value="zaps">
              <ZapsTab connectionId={c.id} orgId={c.orgId} canManage={canManage} />
            </TabsContent>
          ) : null}
          <TabsContent value="health">
            {showWebhook && live && c.health === 'awaiting' ? <AwaitingCard c={c} /> : null}
            <HealthPanel
              connection={c}
              canSync={canManage && canSync && c.enabled}
              canManage={canManage}
              pushOnly={!canSync}
              onWebhookTab={showWebhook ? () => setTab('webhook') : undefined}
              retrying={actions.sync.isPending}
              onRetry={() => void sync()}
            />
            {showWebhook && live ? (
              <div className="mt-6">
                <WebhookFailures connectionId={connectionId} canManage={canManage} />
              </div>
            ) : null}
          </TabsContent>
          <TabsContent value="mapping">
            <MappingTab
              key={`${JSON.stringify(c.mapping ?? {})}|${c.defaultTemplateId}`}
              c={c}
              canManage={canManage}
              sample={sample}
              loadingSample={actions.test.isPending}
              onLoadSample={() => void runTest()}
            />
          </TabsContent>
          <TabsContent value="config">
            <ConfigTab c={c} canManage={canManage} onSaved={() => setTest(undefined)} />
          </TabsContent>
          <TabsContent value="settings">
            <SettingsTab c={c} canManage={canManage} onSaved={() => setTest(undefined)} />
          </TabsContent>
          {showWebhook ? (
            <TabsContent value="webhook">
              <WebhookPanel
                connectionId={c.id}
                url={c.webhookUrl}
                hasSecret={c.hasWebhookSecret}
                canManage={canManage}
                sender={sender}
                prevUntil={c.webhookPrevUntil}
                awaiting={c.health === 'awaiting'}
                initialSecret={heldSecret(c.id)}
                secretFormat={guide.data?.secret}
                onRotate={async (webhookSecret, overlapSeconds) => {
                  if (!canManage) return;
                  await actions.update.mutateAsync({
                    webhookSecret,
                    overlapSeconds: overlapSeconds as 0 | 3600 | 86400 | 604800,
                  });
                  setTest(undefined);
                }}
              />
            </TabsContent>
          ) : null}
          {live ? <SyncTabPanels tabs={syncTab} c={c} canManage={canManage} /> : null}
        </Tabs>
      </TwoPane>
      {canManage ? (
        <TypedConfirmDialog
          open={del}
          onOpenChange={setDel}
          {...deleteConfirm('connection', c.name)}
          word={confirmWord({ title: c.name })}
          onConfirm={async () => {
            await actions.remove.mutateAsync();
            toast.success('Connection deleted');
            void navigate({ to: '/admin/connections', replace: true });
          }}
        />
      ) : null}
    </>
  );
}
