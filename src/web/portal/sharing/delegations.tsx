import { useEffect, useRef, useState } from 'react';
import { IdSchema, OkSchema } from '@/shared/contracts/common.ts';
import {
  type ActiveDelegation,
  type DelegationAction,
  DelegationInvitationSchema,
  DelegationSchema,
  RedeemDelegationSchema,
} from '@/shared/contracts/person-delegations.ts';
import { api, PAGE_FETCH_TIMEOUT_MS } from '../../lib/api.ts';
import { formatDateTime } from '../../lib/format.ts';
import { runFresh } from '../../lib/step-up.ts';
import { Button, CopyButton, FormField, Input, Select, toast } from '../../ui/index.ts';

const labels: Record<DelegationAction, string> = {
  list: 'List request',
  preview: 'Review request',
  accept: 'Allow sharing',
  decline: 'Decline sharing',
  grant: 'Grant access',
  withdraw: 'Withdraw sharing',
};
const options = (['preview', 'list', 'accept', 'decline'] as const).map((value) => ({
  value,
  label: labels[value],
}));
const path = (passId: string) =>
  `/api/v1/me/profile/passes/${encodeURIComponent(passId)}/delegations`;

interface Account {
  userId: string;
  current: () => boolean;
}

function useDelegation({ userId, current }: Account) {
  const active = useRef<AbortController | null>(null);
  const latest = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(
    () => () => {
      latest.current?.abort();
      active.current = null;
    },
    [],
  );
  function submit(label: string, action: (signal: AbortSignal) => Promise<void>) {
    if (active.current || !current()) return;
    const run = new AbortController();
    latest.current?.abort();
    latest.current = run;
    active.current = run;
    void runFresh(
      async () => {
        if (!current() || run.signal.aborted) return;
        active.current = run;
        setBusy(true);
        try {
          await action(run.signal);
        } catch (error) {
          if (!run.signal.aborted && current()) toast.error(error, 'Could not update delegation');
        } finally {
          if (!run.signal.aborted && current()) setBusy(false);
          active.current = null;
        }
      },
      { label },
    ).then(() => {
      if (active.current === run) active.current = null;
    });
  }
  return {
    busy,
    submit,
    headers: { 'x-passbook-account': userId },
    timeoutMs: PAGE_FETCH_TIMEOUT_MS,
  };
}

export function UseInvitation({
  userId,
  current,
  onRedeem,
}: Account & {
  onRedeem: (requestId: string, passId: string, action: DelegationAction) => Promise<void>;
}) {
  const [open, show] = useState(false);
  const [code, setCode] = useState('');
  const { busy, submit, headers, timeoutMs } = useDelegation({ userId, current });
  const value = code.trim();
  const dot = value.lastIndexOf('.');
  const passId = value.slice(0, dot);
  const data = RedeemDelegationSchema.safeParse({
    expectedUserId: userId,
    invitation: value.slice(dot + 1),
  });
  function close() {
    setCode('');
    show(false);
  }
  if (!open)
    return (
      <Button size="sm" variant="outline" onClick={() => show(true)}>
        Use invitation
      </Button>
    );
  return (
    <div className="grid min-w-0 gap-3">
      <FormField label="Sharing invitation code">
        {(props) => (
          <Input
            {...props}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={193}
            value={code}
            disabled={busy}
            onChange={(e) => setCode(e.currentTarget.value)}
          />
        )}
      </FormField>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={busy} onClick={close}>
          Cancel
        </Button>
        <Button
          size="sm"
          disabled={busy || dot < 1 || !IdSchema.safeParse(passId).success || !data.success}
          onClick={() => {
            if (!data.success) return;
            submit('Use invitation', async (signal) => {
              const grant = await api.post(`${path(passId)}/accept`, DelegationSchema, data.data, {
                headers,
                signal,
                timeoutMs,
              });
              if (signal.aborted || !current()) return;
              close();
              await onRedeem(grant.requestId, passId, grant.action);
            });
          }}
        >
          Accept invitation
        </Button>
      </div>
    </div>
  );
}

export function ManageDelegations({
  userId,
  current,
  requestId,
  passId,
  grants,
  canInvite,
  reload,
}: Account & {
  requestId: string;
  passId: string;
  grants: ActiveDelegation[];
  canInvite: boolean;
  reload: () => Promise<void>;
}) {
  const [open, show] = useState(false);
  const [action, setAction] = useState('preview');
  const [invite, setInvite] = useState<typeof DelegationInvitationSchema._output>();
  const { busy, submit, headers, timeoutMs } = useDelegation({ userId, current });
  useEffect(() => {
    if (!invite) return;
    const timer = setTimeout(
      () => setInvite(undefined),
      Math.max(0, invite.expiresAt - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [invite]);
  function issue() {
    submit('Create invitation', async (signal) => {
      const result = await api.post(
        path(passId),
        DelegationInvitationSchema,
        {
          expectedUserId: userId,
          requestId,
          action,
          expiresAt: Date.now() + 15 * 60_000,
        },
        { headers, signal, timeoutMs },
      );
      if (signal.aborted || !current()) return;
      if (
        result.requestId !== requestId ||
        result.action !== action ||
        result.expiresAt <= Date.now()
      )
        throw new Error('Invitation unavailable');
      setInvite(result);
    });
  }
  function revoke(grant: ActiveDelegation) {
    submit('Revoke delegation', async (signal) => {
      try {
        await api.post(
          `${path(passId)}/${encodeURIComponent(grant.id)}/revoke`,
          OkSchema,
          {
            expectedUserId: userId,
            revision: grant.revision,
          },
          { headers, signal, timeoutMs },
        );
      } finally {
        if (!signal.aborted && current()) {
          setInvite(undefined);
          await reload();
        }
      }
    });
  }
  if (!canInvite && !grants.length) return null;
  const code = invite && `${passId}.${invite.invitation}`;
  return (
    <section aria-label="Delegations" className="mt-4 grid min-w-0 gap-3">
      {grants.map((grant) => (
        <div key={grant.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span>
            {labels[grant.action]} · {grant.accepted ? 'Invitation accepted' : 'Invited'} ·{' '}
            {formatDateTime(grant.expiresAt)}
          </span>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => revoke(grant)}>
            Revoke
          </Button>
        </div>
      ))}
      {canInvite && !open ? (
        <Button size="sm" variant="outline" onClick={() => show(true)}>
          Delegate
        </Button>
      ) : null}
      {open && canInvite ? (
        <>
          {invite && code ? (
            <>
              <div className="flex items-center justify-between gap-2 text-sm">
                <span>
                  {labels[invite.action]} · {formatDateTime(invite.expiresAt)}
                </span>
                <CopyButton label="Copy sharing invitation" value={code} />
              </div>
              <code className="break-all text-sm">{code}</code>
            </>
          ) : (
            <FormField label="Permission">
              {(props) => (
                <Select
                  {...props}
                  options={options}
                  value={action}
                  onValueChange={setAction}
                  disabled={busy}
                />
              )}
            </FormField>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => {
                setInvite(undefined);
                show(false);
                if (invite) void reload();
              }}
            >
              Close invitation
            </Button>
            {!invite ? (
              <Button size="sm" disabled={busy} onClick={issue}>
                Create invitation
              </Button>
            ) : (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => revoke({ ...invite, accepted: false })}
              >
                Revoke invitation
              </Button>
            )}
          </div>
        </>
      ) : null}
    </section>
  );
}
