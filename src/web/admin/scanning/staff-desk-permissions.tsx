import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { DeskPermissionsSchema } from '@/shared/contracts/scan-profile-desk.ts';
import { api } from '@/web/lib/api.ts';
import { isApiError } from '@/web/lib/errors.ts';
import { getMode } from '@/web/lib/mode.ts';
import { sessionQuery } from '@/web/lib/session.ts';
import { isStepUp, requestStepUp, runFresh } from '@/web/lib/step-up.ts';
import {
  Dialog,
  DialogContent,
  FormDialog,
  QueryFailed,
  SkeletonRows,
  SwitchRow,
  toast,
} from '@/web/ui/index.ts';
import { type ScanStaff, staffPath } from './staff-dialogs.tsx';

type Permissions = {
  mayOpen: boolean;
  mayReset: boolean;
  maySkip: boolean;
  mayCard: boolean;
  revision: number;
};
const normalize = (value: {
  mayOpen: boolean;
  mayReset: boolean;
  maySkip: boolean;
  mayCard?: boolean | undefined;
  revision: number;
}): Permissions => ({
  ...value,
  mayCard: value.mayCard ?? false,
});
const fields = [
  ['mayOpen', 'Open review'],
  ['mayReset', 'Reset request'],
  ['maySkip', 'Skip check'],
  ['mayCard', 'Card-only review'],
] as const;

export function StaffDeskPermissions({
  orgId,
  staff,
  onClose,
}: {
  orgId: string;
  staff: ScanStaff;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const session = client.getQueryData(sessionQuery.queryKey);
  const userId = session?.authenticated ? session.user.id : '';
  const path = `${staffPath(staff.id)}/desk-permissions`;
  const [notice, setNotice] = useState('');
  const query = useQuery({
    queryKey: ['admin', 'scanning', 'desk-permissions', orgId, staff.id, userId, 'test'],
    queryFn: ({ signal }) =>
      api.get(path, DeskPermissionsSchema, { query: { orgId }, signal }).then(normalize),
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  if (!query.data || query.isFetching || query.isRefetchError)
    return (
      <Dialog open onOpenChange={(open) => !open && onClose()}>
        <DialogContent title={`Desk permissions · ${staff.name}`}>
          {query.isError ? (
            <QueryFailed
              subject="Desk permissions"
              error={query.error}
              onRetry={() => query.refetch()}
              compact
            />
          ) : (
            <SkeletonRows rows={4} label="Loading desk permissions" />
          )}
        </DialogContent>
      </Dialog>
    );
  return (
    <Editor
      key={`${query.data.revision}:${query.dataUpdatedAt}`}
      initial={query.data}
      orgId={orgId}
      userId={userId}
      staff={staff}
      path={path}
      notice={notice}
      onClose={onClose}
      reload={async (message) => {
        setNotice(message);
        await query.refetch({ throwOnError: true });
      }}
    />
  );
}

function Editor({
  initial,
  orgId,
  userId,
  staff,
  path,
  notice,
  onClose,
  reload,
}: {
  initial: Permissions;
  orgId: string;
  userId: string;
  staff: ScanStaff;
  path: string;
  notice: string;
  onClose: () => void;
  reload: (message: string) => Promise<void>;
}) {
  const client = useQueryClient();
  const [draft, setDraft] = useState(initial);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const current = () => {
    const session = client.getQueryData(sessionQuery.queryKey);
    return (
      active.current &&
      getMode() === 'test' &&
      session?.authenticated === true &&
      session.user.id === userId &&
      session.amr !== 'org_sso'
    );
  };
  const dirty = fields.some(([key]) => draft[key] !== initial[key]);
  async function save() {
    if (!current()) return;
    try {
      await api.put(path, DeskPermissionsSchema, draft, { query: { orgId } });
      if (current()) {
        toast.success('Desk permissions saved');
        onClose();
      }
    } catch (error) {
      if (!current()) return;
      if (isStepUp(error)) {
        requestStepUp({
          label: 'Save desk permissions',
          retry: {
            label: 'Save permissions',
            run: () => save().catch((e) => toast.error(e, 'Could not save permissions.')),
          },
        });
        return;
      }
      if (
        isApiError(error) &&
        (error.status === 409 || error.status === 0 || error.status >= 500)
      ) {
        await reload(
          error.status === 409
            ? 'Permissions changed. Review them and save again.'
            : 'Could not confirm the save. Review permissions and try again.',
        );
        return;
      }
      throw error;
    }
  }
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Desk permissions · ${staff.name}`}
      dirty={dirty}
      submitLabel="Save permissions"
      onSubmit={() =>
        dirty
          ? runFresh(save, { label: 'Save desk permissions', retryLabel: 'Save permissions' })
          : onClose()
      }
      notice={
        notice ? (
          <p role="alert" className="text-sm text-danger">
            {notice}
          </p>
        ) : undefined
      }
    >
      {fields.map(([key, label]) => (
        <SwitchRow
          key={key}
          label={label}
          checked={draft[key]}
          onCheckedChange={(checked) => setDraft((value) => ({ ...value, [key]: checked }))}
        />
      ))}
    </FormDialog>
  );
}
