import { Check, Plus, ShieldOff, UserMinus } from 'lucide-react';
import { useState } from 'react';
import type { PlatformAdminMember } from '@/shared/contracts/idp-access.ts';
import { ADMIN_COPY as C } from '@/shared/copy/platform-admin-pages.ts';
import { STEP_UP_ACTIONS } from '@/shared/copy/step-up-actions.ts';
import {
  makeAdminConfirm,
  removeAdminConfirm,
  removeExternalAdminConfirm,
} from '@/web/lib/confirms-idp.ts';
import { ENTITY } from '@/web/lib/entities.ts';
import { personLabel } from '@/web/lib/format.ts';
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
import { useUser } from '../../users/queries.ts';
import { useAdminActions, usePlatformAdmins, withStepUp } from './admin-queries.ts';

type Ask = { kind: 'confirm' | 'remove' | 'external'; member: PlatformAdminMember; name: string };

const shortSubject = (subject: string) =>
  subject.length > 12 ? `${subject.slice(0, 8)}…${subject.slice(-4)}` : subject;

function AdminRow({ member, onAsk }: { member: PlatformAdminMember; onAsk: (ask: Ask) => void }) {
  const user = useUser(member.userId ?? '');
  const name = user.data ? personLabel(user.data) : null;
  const title = name ?? C.unknown;
  const ask = (kind: Ask['kind']) => () => onAsk({ kind, member, name: title });
  const actions: RowAction[] = [];
  if (member.userId !== null) {
    if (member.source === 'polaris_id') {
      actions.push({ label: C.confirm, icon: Check, onSelect: ask('confirm') });
      actions.push({
        label: C.removeExternal,
        icon: ShieldOff,
        destructive: true,
        onSelect: ask('external'),
      });
    } else {
      actions.push({
        label: C.remove,
        icon: UserMinus,
        destructive: true,
        onSelect: ask('remove'),
      });
    }
  }
  return (
    <ListRow
      rowId={member.subject}
      leading={
        member.userId && name ? (
          <EntityAvatar kind="user" id={member.userId} name={name} size={24} />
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
          {member.pending ? <Badge tone="warning">{C.pending}</Badge> : null}
        </>
      }
      meta={
        member.userId ? undefined : (
          <code className="font-mono">{shortSubject(member.subject)}</code>
        )
      }
      trailing={
        actions.length ? <RowActions label={`Actions for ${title}`} actions={actions} /> : null
      }
    />
  );
}

/** Platform admins with where each came from. Confirm adopts one added in Polaris ID; Remove ends access at once. */
export function AdminMembersCard() {
  const admins = usePlatformAdmins();
  const { revoke, confirm } = useAdminActions();
  const [adding, setAdding] = useState(false);
  const [asking, setAsking] = useState<Ask | null>(null);
  const items = admins.data?.pages.flatMap((p) => p.items) ?? [];

  const copy = !asking
    ? null
    : asking.kind === 'confirm'
      ? makeAdminConfirm(asking.name)
      : asking.kind === 'remove'
        ? removeAdminConfirm(asking.name)
        : removeExternalAdminConfirm(asking.name);

  const run = async () => {
    const userId = asking?.member.userId;
    if (!asking || !userId) return;
    if (asking.kind === 'confirm') {
      const done = await withStepUp(STEP_UP_ACTIONS.grantAdmin, () => confirm.mutateAsync(userId));
      if (done) toast.success(C.confirmed);
      return;
    }
    const external = asking.kind === 'external';
    const done = await withStepUp(STEP_UP_ACTIONS.revokeAdmin, () =>
      revoke.mutateAsync({ userId, external }),
    );
    if (!done) return;
    if (done.group === 'external') toast.warning(`${C.removed}. ${C.stillIn}`);
    else if (done.group === 'queued') toast.warning(`${C.removed}. ${C.queued}`);
    else toast.success(C.removed);
  };

  return (
    <Card>
      <CardHeader
        title={C.adminsTitle}
        actions={
          <Button
            size="sm"
            variant="outline"
            iconStart={<Plus aria-hidden />}
            onClick={() => setAdding(true)}
          >
            {C.add}
          </Button>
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
                <AdminRow key={m.subject} member={m} onAsk={setAsking} />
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
      submitLabel={makeAdminConfirm('').confirmLabel}
      busy={grant.isPending}
      onClose={() => setUserId(undefined)}
      onSubmit={async () => {
        if (!userId) return;
        const done = await withStepUp(STEP_UP_ACTIONS.grantAdmin, () => grant.mutateAsync(userId));
        if (!done) return;
        toast.success(C.made);
        onOpenChange(false);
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
