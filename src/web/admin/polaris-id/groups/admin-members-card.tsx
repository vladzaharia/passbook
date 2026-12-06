import { Check, Plus, ShieldOff, UserMinus } from 'lucide-react';
import { useState } from 'react';
import type { PlatformAdminMember } from '@/shared/contracts/idp-access.ts';
import { PLATFORM_ADMIN_COPY as C } from '@/shared/copy/platform-admin.ts';
import { STEP_UP_ACTIONS } from '@/shared/copy/step-up-actions.ts';
import {
  confirmAdminConfirm,
  removeAdminConfirm,
  removeExternalAdminConfirm,
} from '@/web/lib/confirms-idp.ts';
import { ENTITY } from '@/web/lib/entities.ts';
import { personLabel } from '@/web/lib/format.ts';
import { useSession } from '@/web/lib/session.ts';
import { EntityPicker } from '@/web/ui/entity-picker.tsx';
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  ConfirmDialog,
  EntityAvatar,
  FormDialog,
  FormField,
  ListRow,
  ListRows,
  type RowAction,
  RowActions,
  SkeletonRows,
  StateView,
  toast,
  useFormErrors,
} from '@/web/ui/index.ts';
import { QueryFailed } from '@/web/ui/query-failed.tsx';
import { toastRemoved, useAdminActions, usePlatformAdmins, withStepUp } from './admin-queries.ts';
import { NoAccount } from './no-account.tsx';

type Ask = { kind: 'confirm' | 'remove' | 'external'; member: PlatformAdminMember; name: string };

const nameOf = (m: PlatformAdminMember) =>
  m.userId ? personLabel({ name: m.name, primaryEmail: m.email }) : C.unknown;

/**
 * What can be done to a row. Never offered: anything on yourself, on a pinned admin, on a removal still
 * pending, or removing the last PassBook admin; the server refuses those too.
 */
function actionsOf(
  m: PlatformAdminMember,
  opts: { self: boolean; lastPassbook: boolean; onAsk: (kind: Ask['kind']) => void },
): RowAction[] {
  if (opts.self || m.pending) return [];
  // No PassBook account yet: it can only be taken out of the group, and confirmed after its first sign-in.
  if (m.userId === null)
    return m.pinned
      ? []
      : [
          {
            label: C.removeExternal,
            icon: ShieldOff,
            destructive: true,
            onSelect: () => opts.onAsk('external'),
          },
        ];
  if (m.source === 'polaris_id')
    return [
      { label: C.confirm, icon: Check, onSelect: () => opts.onAsk('confirm') },
      ...(m.pinned
        ? []
        : [
            {
              label: C.removeExternal,
              icon: ShieldOff,
              destructive: true,
              onSelect: () => opts.onAsk('external'),
            },
          ]),
    ];
  if (m.pinned || opts.lastPassbook) return [];
  return [
    { label: C.remove, icon: UserMinus, destructive: true, onSelect: () => opts.onAsk('remove') },
  ];
}

function AdminRow({
  member,
  selfId,
  lastPassbook,
  canWrite,
  onAsk,
}: {
  member: PlatformAdminMember;
  selfId: string | undefined;
  lastPassbook: boolean;
  canWrite: boolean;
  onAsk: (ask: Ask) => void;
}) {
  const title = nameOf(member);
  const actions = canWrite
    ? actionsOf(member, {
        self: member.userId !== null && member.userId === selfId,
        lastPassbook,
        onAsk: (kind) => onAsk({ kind, member, name: title }),
      })
    : [];
  const subject = member.userId ? title : `${title} ${member.subject}`;
  return (
    <ListRow
      rowId={member.subject}
      leading={
        member.userId ? (
          <EntityAvatar kind="user" id={member.userId} name={title} size={24} />
        ) : (
          <ENTITY.user.icon aria-hidden className="size-4 text-fg-muted" />
        )
      }
      title={title}
      pills={
        <>
          <Badge tone={member.source === 'polaris_id' ? 'warning' : 'neutral'}>
            {C.source[member.source]}
          </Badge>
          {member.pinned ? <Badge>{C.pinnedBadge}</Badge> : null}
          {member.pending ? <Badge tone="danger">{C.pending}</Badge> : null}
        </>
      }
      meta={
        member.userId ? (
          member.email && member.name ? (
            member.email
          ) : undefined
        ) : (
          <NoAccount subject={member.subject} />
        )
      }
      trailing={
        actions.length ? <RowActions label={`Actions for ${subject}`} actions={actions} /> : null
      }
    />
  );
}

/** Platform admins with where each came from. Confirm adopts one added in Polaris ID; Remove ends access at once. */
export function AdminMembersCard({ canWrite }: { canWrite: boolean }) {
  const admins = usePlatformAdmins();
  const { revoke, confirm } = useAdminActions();
  const { authed } = useSession();
  const [adding, setAdding] = useState(false);
  const [asking, setAsking] = useState<Ask | null>(null);
  const items = admins.data?.pages.flatMap((p) => p.items) ?? [];
  const passbook = items.filter((m) => m.source === 'passbook' && !m.pending);
  const lastPassbook = passbook.length <= 1 && !admins.hasNextPage;

  const copy = !asking
    ? null
    : asking.kind === 'confirm'
      ? confirmAdminConfirm(asking.name)
      : asking.kind === 'remove'
        ? removeAdminConfirm(asking.name)
        : removeExternalAdminConfirm(asking.name);

  const run = async () => {
    if (!asking) return;
    const userId = asking.member.userId;
    if (asking.kind === 'confirm') {
      if (!userId) return;
      await withStepUp(
        STEP_UP_ACTIONS.grantAdmin,
        () => confirm.mutateAsync(userId),
        () => toast.success(C.confirmed),
      );
      return;
    }
    const external = asking.kind === 'external';
    const subject = userId === null;
    await withStepUp(
      STEP_UP_ACTIONS.revokeAdmin,
      () => revoke.mutateAsync({ id: userId ?? asking.member.subject, external, subject }),
      toastRemoved,
    );
  };

  return (
    <Card id="platform-admins">
      <CardHeader
        title={C.adminsTitle}
        actions={
          canWrite ? (
            <Button
              size="sm"
              variant="outline"
              iconStart={<Plus aria-hidden />}
              onClick={() => setAdding(true)}
            >
              {C.add}
            </Button>
          ) : null
        }
      />
      <CardBody>
        {admins.isPending ? (
          <SkeletonRows label="Loading platform admins" />
        ) : admins.isError ? (
          <QueryFailed
            error={admins.error}
            subject="Platform admins"
            onRetry={() => admins.refetch()}
            compact
          />
        ) : items.length === 0 ? (
          <StateView size="inline" art={ENTITY.user.art} title={C.none} />
        ) : (
          <div className="flex flex-col gap-3">
            <ListRows label="Platform admins">
              {items.map((m) => (
                <AdminRow
                  key={m.subject}
                  member={m}
                  selfId={authed?.user.id}
                  lastPassbook={lastPassbook}
                  canWrite={canWrite}
                  onAsk={setAsking}
                />
              ))}
            </ListRows>
            {admins.hasNextPage ? (
              <Button
                size="sm"
                variant="ghost"
                className="self-start"
                loading={admins.isFetchingNextPage}
                onClick={() => admins.fetchNextPage()}
              >
                {C.more}
              </Button>
            ) : null}
          </div>
        )}
      </CardBody>
      <AddAdminDialog open={adding} onOpenChange={setAdding} />
      <ConfirmDialog
        open={asking !== null}
        onOpenChange={(open) => !open && setAsking(null)}
        {...(copy ?? { title: '', confirmLabel: '', description: '' })}
        destructive={asking?.kind !== 'confirm'}
        onConfirm={run}
      />
    </Card>
  );
}

function AddAdminDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { grant } = useAdminActions();
  const [userId, setUserId] = useState<string>();
  const check = useFormErrors(userId ? {} : { userId: C.pickUser });
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={C.add}
      size="sm"
      dirty={Boolean(userId)}
      check={check}
      submitLabel={C.makeAdmin}
      busy={grant.isPending}
      onClose={() => setUserId(undefined)}
      onSubmit={async () => {
        if (!userId) return;
        await withStepUp(
          STEP_UP_ACTIONS.grantAdmin,
          () => grant.mutateAsync(userId),
          () => {
            toast.success(C.made);
            onOpenChange(false);
          },
        );
      }}
    >
      {({ errors }) => (
        <FormField label="User" required error={check.errors.userId ?? errors.userId}>
          {(control) => (
            <EntityPicker
              {...control}
              kind="user"
              value={userId}
              onValueChange={setUserId}
              placeholder="Pick a user"
            />
          )}
        </FormField>
      )}
    </FormDialog>
  );
}
