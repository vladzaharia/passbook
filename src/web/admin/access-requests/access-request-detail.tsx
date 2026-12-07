import { useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { UserPlus } from 'lucide-react';
import { useState } from 'react';
import type { AccessRequestDetail } from '@/shared/contracts/access-requests.ts';
import { ACCESS_REQUESTS_COPY as COPY } from '@/shared/copy/access-requests.ts';
import { ACTION_ICON } from '@/web/lib/action-icons.ts';
import { deleteRequestConfirm } from '@/web/lib/confirms.ts';
import { formatDateTime } from '@/web/lib/format.ts';
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  ConfirmDialog,
  CopyButton,
  detailError,
  EntityAvatar,
  ListRow,
  ListRows,
  PageHeader,
  SkeletonDetail,
  StatusPill,
  TwoPane,
  toast,
} from '@/web/ui/index.ts';
import { useIdpConnected } from '../idp/status-queries.ts';
import { NewUserWizard } from '../users/invite/new-user-wizard.tsx';
import { useOfferedPlanIds } from '../users/invite/offered-plans.ts';
import { stashedDraftFor } from '../users/invite/provision-stash.ts';
import { usePlanNames, useRequest, useRequestMutations } from './api.ts';
import { DeclineDialog } from './decline-dialog.tsx';
import { requestKeys } from './keys.ts';
import { RequestFields } from './request-fields.tsx';
import { RequestFlags } from './request-flags.tsx';
import { setupDraft } from './setup-draft.ts';
import { STATE_TONE } from './state-tone.ts';

const CRUMB = { label: 'Access requests', to: '/admin/platform/access-requests' } as const;

export function AccessRequestDetailPage({ requestId }: { requestId: string }) {
  const query = useRequest(requestId);
  const crumbs = [CRUMB, { label: query.data?.name ?? 'Request' }];
  if (query.isPending) {
    return (
      <>
        <PageHeader title="Request" breadcrumbs={crumbs} />
        <SkeletonDetail label="Loading request" />
      </>
    );
  }
  if (query.isError) {
    return detailError(query, {
      entity: 'user',
      noun: 'Request',
      to: CRUMB.to,
      header: <PageHeader title="Request" breadcrumbs={crumbs} />,
    });
  }
  return <Loaded request={query.data} crumbs={crumbs} />;
}

function Loaded({
  request: r,
  crumbs,
}: {
  request: AccessRequestDetail;
  crumbs: { label: string; to?: string }[];
}) {
  const { decline, reopen, remove } = useRequestMutations(r.id);
  const connected = useIdpConnected();
  const offered = useOfferedPlanIds();
  const planNames = usePlanNames();
  const navigate = useNavigate();
  const [declining, setDeclining] = useState(false);
  const [deleting, setDeleting] = useState(false);
  // Back from a step-up the stashed draft says which request it was for.
  const [setting, setSetting] = useState(() => stashedDraftFor(r.id) !== undefined);
  const del = deleteRequestConfirm(r.name);

  const reopenNow = async () => {
    try {
      await reopen.mutateAsync();
      toast.success('Request reopened');
    } catch (cause) {
      toast.error(cause, 'Could not reopen');
    }
  };

  const canSetUp = r.state === 'pending';
  return (
    <>
      <PageHeader
        title={r.name}
        breadcrumbs={crumbs}
        avatar={<EntityAvatar kind="user" id={r.id} name={r.name} size={40} />}
        meta={
          <>
            <StatusPill status={r.state} tone={STATE_TONE[r.state]}>
              {COPY.states[r.state]}
            </StatusPill>
            <span className="inline-flex items-center gap-1 text-sm text-fg-muted">
              {r.email}
              <CopyButton value={r.email} label="Copy email" />
            </span>
          </>
        }
        actions={
          <>
            {canSetUp ? (
              <>
                <Button
                  iconStart={<UserPlus aria-hidden />}
                  disabled={!connected}
                  aria-describedby={connected ? undefined : 'setup-reason'}
                  onClick={() => setSetting(true)}
                >
                  {COPY.actions.setup}
                </Button>
                <Button variant="outline" onClick={() => setDeclining(true)}>
                  {COPY.actions.decline}
                </Button>
              </>
            ) : null}
            {r.state === 'declined' ? (
              <Button variant="outline" loading={reopen.isPending} onClick={() => void reopenNow()}>
                {COPY.actions.reopen}
              </Button>
            ) : null}
            <Button
              variant="outline"
              iconStart={<ACTION_ICON.delete aria-hidden />}
              onClick={() => setDeleting(true)}
            >
              {COPY.actions.delete}
            </Button>
          </>
        }
      />
      {canSetUp && !connected ? (
        <p id="setup-reason" className="mb-3 text-sm text-fg-muted">
          Polaris ID is not connected.
        </p>
      ) : null}
      <TwoPane
        aside={
          <>
            <RequestFlags request={r} />
            {r.invitations.length > 0 ? (
              <Card>
                <CardHeader title="Invitations" />
                <CardBody>
                  <ListRows label="Invitations">
                    {r.invitations.map((i) => (
                      <ListRow
                        key={i.id}
                        title={
                          <Link
                            to="/admin/platform/users"
                            search={{ view: 'pending' }}
                            className="cursor-pointer text-accent-fg"
                          >
                            {formatDateTime(i.createdAt)}
                          </Link>
                        }
                        trailing={<StatusPill status={i.state} />}
                      />
                    ))}
                  </ListRows>
                </CardBody>
              </Card>
            ) : null}
          </>
        }
      >
        <Card>
          <CardBody>
            <RequestFields request={r} planNames={planNames.data} />
          </CardBody>
        </Card>
      </TwoPane>
      <DeclineDialog
        open={declining}
        onOpenChange={setDeclining}
        name={r.name}
        onConfirm={async (email) => {
          await decline.mutateAsync(email);
          toast.success('Request declined');
        }}
      />
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={del.title}
        description={del.description}
        confirmLabel={del.confirmLabel}
        destructive
        onConfirm={async () => {
          await remove.mutateAsync();
          toast.success('Request deleted');
          void navigate({ to: CRUMB.to });
        }}
      />
      {connected && offered.data ? (
        <SetupWizard request={r} offered={offered.data} open={setting} onOpenChange={setSetting} />
      ) : null}
    </>
  );
}

/** Mounted once the plans are known, so the seed is right at first render and later refetches leave what is typed alone. */
function SetupWizard({
  request,
  offered,
  open,
  onOpenChange,
}: {
  request: AccessRequestDetail;
  offered: string[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const client = useQueryClient();
  const [seed] = useState(() => setupDraft(request, new Set(offered)));
  return (
    <NewUserWizard
      open={open}
      onOpenChange={onOpenChange}
      seed={seed}
      onSent={() => void client.invalidateQueries({ queryKey: requestKeys.all })}
    />
  );
}
