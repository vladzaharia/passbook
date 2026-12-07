import { Check, Pause, ShieldCheck, ShieldOff, UserMinus, UserPlus, Users } from 'lucide-react';
import { useState } from 'react';
import { type AccessView, REVOKABLE_ROLES } from '@/shared/contracts/idp-access.ts';
import { IDP_COPY, idpPlural } from '@/shared/copy/idp.ts';
import { PLATFORM_ADMIN_COPY as C } from '@/shared/copy/platform-admin.ts';
import { STEP_UP_ACTIONS } from '@/shared/copy/step-up-actions.ts';
import {
  confirmAdminConfirm,
  makeAdminConfirm,
  removeAdminConfirm,
  removeExternalAdminConfirm,
  removeExternalConfirm,
  restoreRoleConfirm,
  revokeRoleConfirm,
} from '@/web/lib/confirms-idp.ts';
import { formatDateTime } from '@/web/lib/format.ts';
import {
  Badge,
  Card,
  CardBody,
  CardHeader,
  CardLink,
  ConfirmDialog,
  KeyValue,
  ListRow,
  ListRows,
  type RowAction,
  RowActions,
  toast,
} from '@/web/ui/index.ts';
import { useIdpStatus } from '../../idp/status-queries.ts';
import {
  toastRemoved,
  useAdminActions,
  withStepUp,
} from '../../polaris-id/groups/admin-queries.ts';
import { useAccessActions } from './queries.ts';

type Role = AccessView['roles'][number];
type GrantableRole = 'developer' | 'personal';
type Act = { kind: 'restore' | 'revoke' | 'remove'; role: Role['role'] };
type AdminAct = 'make' | 'remove' | 'confirm' | 'external';

/** Why the role is on: the sources PassBook counted, or what Polaris ID showed. */
function why(r: Role): string {
  if (r.held) return IDP_COPY.paused;
  const orgs = (list: Role['memberships']) => list.map((m) => m.org.name).join(', ');
  if (r.role === 'console' && r.wanted)
    return `From ${idpPlural(r.memberships.length, 'membership')}`;
  if (r.sponsorships.length) return `Sponsored by ${orgs(r.sponsorships)}`;
  if (r.grantedAt) return `Granted ${formatDateTime(r.grantedAt, '')}`;
  if (r.presence === 'external') return IDP_COPY.account.external;
  return 'Not given';
}

function state(r: Role) {
  if (r.held) return <Badge tone="warning">{IDP_COPY.accessPaused}</Badge>;
  if (r.error) return <Badge tone="danger">Failed</Badge>;
  if (r.present === true || (r.wanted && r.present === null))
    return <Badge tone="success">On</Badge>;
  return <Badge>Off</Badge>;
}

/**
 * Per role: what PassBook wants and why, what Polaris ID showed, and the one action that fits.
 * Console follows memberships and is never granted here; Restore, Revoke and Remove ask first.
 */
export function AccessCard({
  access,
  person,
  userId,
  self,
  onStarted,
}: {
  access: AccessView;
  person: string;
  userId: string;
  self: boolean;
  onStarted: (id: string) => void;
}) {
  const actions = useAccessActions(userId, onStarted);
  const [asking, setAsking] = useState<Act | null>(null);
  const [askingAdmin, setAskingAdmin] = useState<AdminAct | null>(null);
  const admin = useAdminActions();
  const canWrite = useIdpStatus().data?.protectedMembers === true;
  const adminCopy =
    askingAdmin === 'remove'
      ? removeAdminConfirm(person)
      : askingAdmin === 'external'
        ? removeExternalAdminConfirm(person)
        : askingAdmin === 'confirm'
          ? confirmAdminConfirm(person)
          : makeAdminConfirm(person);
  const runAdmin = async () => {
    if (askingAdmin === 'make')
      return withStepUp(
        STEP_UP_ACTIONS.grantAdmin,
        () => admin.grant.mutateAsync(userId),
        () => toast.success(C.made),
      );
    if (askingAdmin === 'confirm')
      return withStepUp(
        STEP_UP_ACTIONS.grantAdmin,
        () => admin.confirm.mutateAsync(userId),
        () => toast.success(C.confirmed),
      );
    const external = askingAdmin === 'external';
    return withStepUp(
      STEP_UP_ACTIONS.revokeAdmin,
      () => admin.revoke.mutateAsync({ id: userId, external }),
      toastRemoved,
    );
  };
  const addedInPolaris = !access.adminGrant && access.platformAdmin;
  const adminActions: RowAction[] =
    self || !canWrite || access.adminPending
      ? []
      : access.adminGrant
        ? [
            {
              label: C.remove,
              icon: UserMinus,
              destructive: true,
              onSelect: () => setAskingAdmin('remove'),
            },
          ]
        : addedInPolaris
          ? [
              { label: C.confirm, icon: Check, onSelect: () => setAskingAdmin('confirm') },
              {
                label: C.removeExternal,
                icon: ShieldOff,
                destructive: true,
                onSelect: () => setAskingAdmin('external'),
              },
            ]
          : access.linked && !access.disabled
            ? [{ label: C.makeAdmin, icon: UserPlus, onSelect: () => setAskingAdmin('make') }]
            : [];
  const adminBadge = access.adminPending ? (
    <Badge tone="danger">{C.pending}</Badge>
  ) : access.adminGrant ? (
    <Badge tone="success">{C.on}</Badge>
  ) : addedInPolaris ? (
    <Badge tone="warning">{C.source.polaris_id}</Badge>
  ) : (
    <Badge>{C.off}</Badge>
  );
  const copy = asking
    ? asking.kind === 'restore'
      ? restoreRoleConfirm(asking.role, person)
      : asking.kind === 'revoke'
        ? revokeRoleConfirm(asking.role, person)
        : removeExternalConfirm(asking.role, person)
    : null;

  const grant = async (role: GrantableRole) => {
    try {
      await actions.grant.mutateAsync({ role, grant: true });
      toast.success(`${IDP_COPY.role[role]} access granted`);
    } catch (cause) {
      toast.error(cause, 'Could not grant');
    }
  };
  const rowActions = (r: Role): RowAction[] => {
    const busy = actions.grant.isPending || actions.restore.isPending;
    if (r.held)
      return [
        {
          label: 'Restore',
          icon: ShieldCheck,
          loading: busy,
          onSelect: () => setAsking({ kind: 'restore', role: r.role }),
        },
      ];
    const out: RowAction[] = [];
    if (r.role !== 'console' && r.grantedAt)
      out.push({
        label: 'Revoke',
        icon: UserMinus,
        destructive: true,
        onSelect: () => setAsking({ kind: 'revoke', role: r.role }),
      });
    else if (r.role !== 'console' && r.role !== 'support' && !r.wanted && r.presence !== 'external')
      out.push({
        label: 'Grant',
        icon: UserPlus,
        loading: busy,
        onSelect: () => void grant(r.role as GrantableRole),
      });
    if (r.role === 'personal' && r.presence === 'external' && !r.wanted)
      out.push({
        label: 'Adopt',
        icon: UserPlus,
        loading: busy,
        onSelect: () => void grant('personal'),
      });
    else if (r.presence === 'external' && !r.wanted)
      out.push({
        label: 'Remove',
        icon: ShieldOff,
        destructive: true,
        onSelect: () => setAsking({ kind: 'remove', role: r.role }),
      });
    return out;
  };

  const run = async () => {
    if (!asking) return;
    if (asking.kind === 'restore') {
      await actions.restore.mutateAsync(asking.role);
    } else if (asking.kind === 'revoke') {
      const role = REVOKABLE_ROLES.find((x) => x === asking.role);
      if (!role) return;
      await actions.grant.mutateAsync({
        role,
        grant: false,
      });
      toast.success('Access revoked');
    } else {
      await actions.removeExternal.mutateAsync(asking.role);
      toast.success('Role removed in Polaris ID');
    }
  };

  const account = access.account;
  const accountLabel = !access.linked
    ? IDP_COPY.account.none
    : account.disabledInIdp
      ? IDP_COPY.account.disabled
      : account.class
        ? IDP_COPY.account[account.class]
        : 'Linked';

  return (
    <Card>
      <CardHeader
        title="Polaris ID access"
        actions={<CardLink to="/admin/platform/polaris-id">Polaris ID</CardLink>}
      />
      <CardBody>
        <div className="flex flex-col gap-4">
          <KeyValue items={[{ label: 'Account', value: accountLabel }]} />
          <ListRows label="Access">
            <ListRow
              leading={<ShieldCheck aria-hidden />}
              title={C.grantRow}
              pills={adminBadge}
              trailing={
                adminActions.length ? (
                  <RowActions label={`${C.grantRow} actions`} actions={adminActions} />
                ) : null
              }
            />
            <ListRow
              leading={<Users aria-hidden />}
              title={C.usersRow}
              pills={
                access.inUsersGroup ? (
                  <Badge tone="success">{C.inGroup}</Badge>
                ) : (
                  <Badge>{C.notInGroup}</Badge>
                )
              }
            />
            {access.roles
              .filter((r) => r.role !== 'support' || r.grantedAt !== null || r.held)
              .map((r) => (
                <ListRow
                  key={r.role}
                  leading={r.held ? <Pause aria-hidden /> : <ShieldCheck aria-hidden />}
                  title={IDP_COPY.role[r.role]}
                  pills={state(r)}
                  meta={r.error ? `Last change failed: ${r.error}` : why(r)}
                  trailing={
                    <RowActions
                      label={`${IDP_COPY.role[r.role]} actions`}
                      actions={rowActions(r)}
                    />
                  }
                />
              ))}
          </ListRows>
        </div>
      </CardBody>
      <ConfirmDialog
        open={asking !== null}
        onOpenChange={(open) => !open && setAsking(null)}
        {...(copy ?? { title: '', confirmLabel: '', description: '' })}
        destructive={asking?.kind !== 'restore'}
        onConfirm={run}
      />
      <ConfirmDialog
        open={askingAdmin !== null}
        onOpenChange={(open) => !open && setAskingAdmin(null)}
        {...adminCopy}
        destructive={askingAdmin !== 'make' && askingAdmin !== 'confirm'}
        onConfirm={runAdmin}
      />
    </Card>
  );
}
