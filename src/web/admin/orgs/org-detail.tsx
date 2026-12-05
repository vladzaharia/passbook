import { Link, useNavigate } from '@tanstack/react-router';
import { Pause, Play, ShieldX } from 'lucide-react';
import { useState } from 'react';
import { PERSONAL_ORG_COPY } from '@/shared/copy/personal-org.ts';
import { ACTION_ICON } from '@/web/lib/action-icons.ts';
import { deleteConfirm } from '@/web/lib/confirms.ts';
import { ENTITY } from '@/web/lib/entities.ts';
import { isApiError } from '@/web/lib/errors.ts';
import { formatDateTime, pluralize } from '@/web/lib/format.ts';
import {
  Badge,
  Button,
  Callout,
  Card,
  CardBody,
  CardHeader,
  ConfirmDialog,
  DropdownMenuItem,
  detailError,
  EntityAvatar,
  KeyValue,
  MetaLink,
  MoreMenu,
  PageHeader,
  SkeletonDetail,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  TechnicalDetails,
  TwoPane,
  TypedConfirmDialog,
  toast,
} from '@/web/ui/index.ts';
import { CreatedCallout, useCreated } from '../../ui/created-callout.tsx';
import { HoldsCard } from '../retention/holds-card.tsx';
import { ReceiptsCard } from '../retention/receipts-card.tsx';
import { BootstrapOrgAdmin, ProvisioningCounts, showBootstrap } from './org-provisioning.tsx';
import { OrgStatus } from './orgs-page.tsx';
import { PlanTab } from './plan/plan-tab.tsx';
import { useDeleteOrg, useOrg, useRevokeOrgCredentials, useSetOrgStatus } from './queries.ts';

const REVOKE_WINDOWS = [
  { days: 1, label: 'the last day' },
  { days: 7, label: 'the last 7 days' },
  { days: 30, label: 'the last 30 days' },
] as const;
const DAY_MS = 86_400_000;

/** Suspend is undone from its toast; Reactivate just runs. Neither asks first. */
function useStatusToggle(orgId: string) {
  const setStatus = useSetOrgStatus(orgId);
  const suspend = async () => {
    try {
      await setStatus.mutateAsync('suspended');
      toast.undo('Organization suspended', () => setStatus.mutateAsync('active'));
    } catch (cause) {
      toast.error(cause, 'Could not suspend');
    }
  };
  const reactivate = async () => {
    try {
      await setStatus.mutateAsync('active');
      toast.success('Organization reactivated');
    } catch (cause) {
      toast.error(cause, 'Could not reactivate');
    }
  };
  return { suspend, reactivate, pending: setStatus.isPending };
}

/** Platform provisioning is independent of tenant membership and never loads a workspace. */
export type OrgDetailTab = 'overview' | 'plan';

export function OrgDetailPage({
  orgId,
  canOpenWorkspace,
  tab = 'overview',
  onTab,
}: {
  orgId: string;
  canOpenWorkspace: boolean;
  tab?: OrgDetailTab;
  onTab?: (tab: OrgDetailTab) => void;
}) {
  const query = useOrg(orgId);
  const remove = useDeleteOrg(orgId);
  const status = useStatusToggle(orgId);
  const revokeRecent = useRevokeOrgCredentials(orgId);
  const [revokeDays, setRevokeDays] = useState<number | null>(null);
  const created = useCreated(`org:${orgId}`);
  const navigate = useNavigate();
  const [deleting, setDeleting] = useState(false);
  const crumbs = [
    { label: 'Organizations', to: '/admin/orgs' },
    { label: query.data?.name ?? 'Organization' },
  ];

  if (query.isPending) {
    return (
      <>
        <PageHeader title="Organization" breadcrumbs={crumbs} />
        <SkeletonDetail label="Loading organization" />
      </>
    );
  }
  if (
    !query.data ||
    (query.isError &&
      isApiError(query.error) &&
      (query.error.isUnauthorized || query.error.isForbidden || query.error.isNotFound))
  ) {
    return detailError(query, {
      entity: 'org',
      to: '/admin/orgs',
      header: <PageHeader title="Organization" breadcrumbs={crumbs} />,
    });
  }
  const org = query.data;
  const suspended = org.status === 'suspended';
  const { typed: _typed, ...confirmCopy } = deleteConfirm('org', org.name);
  return (
    <>
      <PageHeader
        title={org.name}
        breadcrumbs={crumbs}
        avatar={<EntityAvatar kind="org" id={org.id} name={org.name} size={40} />}
        meta={
          <>
            <OrgStatus status={org.status} />
            {org.personal ? <Badge>{PERSONAL_ORG_COPY.label}</Badge> : null}
            <span className="font-mono text-xs">{org.slug}</span>
            <MetaLink to="/admin/audit" search={{ filterOrgId: org.id }} icon={ENTITY.audit.icon}>
              Audit log
            </MetaLink>
            <MetaLink to="/admin/identities" icon={ENTITY.identity.icon}>
              Signing identities
            </MetaLink>
          </>
        }
        actions={
          <>
            {canOpenWorkspace ? (
              <Button asChild variant="outline">
                <Link
                  to="/admin/orgs/$orgId"
                  params={{ orgId: org.id }}
                  search={{ view: 'workspace', orgId: org.id }}
                >
                  Open workspace
                </Link>
              </Button>
            ) : null}
            <Button
              variant="outline"
              loading={status.pending}
              iconStart={suspended ? <Play aria-hidden /> : <Pause aria-hidden />}
              onClick={() => void (suspended ? status.reactivate() : status.suspend())}
            >
              {suspended ? 'Reactivate' : 'Suspend'}
            </Button>
            <MoreMenu>
              {suspended
                ? REVOKE_WINDOWS.map((w) => (
                    <DropdownMenuItem key={w.days} onSelect={() => setRevokeDays(w.days)}>
                      <ShieldX aria-hidden />
                      Revoke access from {w.label}
                    </DropdownMenuItem>
                  ))
                : null}
              <DropdownMenuItem destructive onSelect={() => setDeleting(true)}>
                <ACTION_ICON.delete aria-hidden />
                Delete
              </DropdownMenuItem>
            </MoreMenu>
          </>
        }
      />
      {query.isRefetchError ? (
        <Callout
          tone="warning"
          className="mb-6"
          title="Organization refresh failed"
          actions={
            <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
              Retry organization
            </Button>
          }
        >
          The displayed provisioning details may be out of date.
        </Callout>
      ) : null}
      <Tabs value={tab} onValueChange={(t) => onTab?.(t as OrgDetailTab)} className="min-w-0">
        <TabsList aria-label="Organization sections">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="plan">Plan</TabsTrigger>
        </TabsList>
        <TabsContent value="overview">
          <TwoPane
            aside={
              <>
                <ProvisioningCounts org={org} />
                <Card>
                  <CardHeader title="Overview" />
                  <CardBody>
                    <KeyValue
                      items={[
                        { label: 'Slug', value: org.slug, mono: true },
                        ...(org.personalOwner
                          ? [
                              {
                                label: 'Owner',
                                value: org.personalOwner.name ?? org.personalOwner.id,
                              },
                            ]
                          : []),
                        { label: 'Created', value: formatDateTime(org.createdAt) },
                      ]}
                    />
                    <TechnicalDetails
                      className="mt-3"
                      items={[{ label: 'ID', value: org.id, copy: true }]}
                    />
                  </CardBody>
                </Card>
              </>
            }
          >
            {created.shown ? (
              <CreatedCallout
                title="Organization created"
                onDismiss={created.dismiss}
                actions={
                  canOpenWorkspace ? (
                    <Button asChild size="sm">
                      <Link
                        to="/admin/orgs/$orgId"
                        params={{ orgId: org.id }}
                        search={{ view: 'workspace', orgId: org.id }}
                      >
                        Open workspace
                      </Link>
                    </Button>
                  ) : undefined
                }
              />
            ) : null}
            {suspended ? (
              <Callout tone="warning">
                Suspended: passes do not update and its API keys do not work.
              </Callout>
            ) : null}
            {showBootstrap(org) ? (
              <BootstrapOrgAdmin orgId={org.id} active={org.status === 'active'} />
            ) : null}
            <HoldsCard scope="platform" orgId={org.id} canManage />
            <ReceiptsCard scope="platform" orgId={org.id} />
          </TwoPane>
        </TabsContent>
        <TabsContent value="plan">
          <PlanTab orgId={org.id} orgName={org.name} />
        </TabsContent>
      </Tabs>
      <ConfirmDialog
        open={revokeDays !== null}
        onOpenChange={(next) => !next && setRevokeDays(null)}
        title={`Revoke access from ${REVOKE_WINDOWS.find((w) => w.days === revokeDays)?.label ?? ''}?`}
        description="Keys, scanners, invitations, members and staff added since then stop working. Rotate connection credentials by hand."
        confirmLabel="Revoke"
        destructive
        onConfirm={async () => {
          if (revokeDays === null) return;
          const done = await revokeRecent.mutateAsync(Date.now() - revokeDays * DAY_MS);
          const ended = [
            pluralize(done.keys, 'key'),
            pluralize(done.scanners, 'scanner'),
            pluralize(done.memberships, 'member'),
            pluralize(done.invitations + done.developerInvitations, 'invitation'),
            `${done.staff} staff`,
            pluralize(done.sessions, 'session'),
            pluralize(done.endpoints, 'webhook'),
          ].join(', ');
          const rotate = done.connections.length
            ? ` Rotate by hand: ${done.connections.map((c) => c.name).join(', ')}.`
            : '';
          toast.success(`Revoked ${ended}.${rotate}`);
        }}
      />
      <TypedConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        {...confirmCopy}
        description={`${confirmCopy.description} Pass and audit records retain their organization reference; offline Wallet copies are not erased.`}
        word={org.slug}
        onConfirm={async () => {
          await remove.mutateAsync();
          toast.success('Organization deleted');
          // The deleted org's page leaves history: Back lands on the list, not on Not found.
          await navigate({ to: '/admin/orgs', replace: true });
        }}
      />
    </>
  );
}
