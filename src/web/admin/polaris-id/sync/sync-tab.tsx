import { RefreshCw, RotateCw } from 'lucide-react';
import { useState } from 'react';
import type { SetupItem, SetupItemKey } from '@/shared/contracts/idp-setup.ts';
import { SYNC_TAB as T } from '@/shared/copy/idp-page.ts';
import { checkNowConfirm, clearBreakerConfirm } from '@/web/lib/confirms-idp.ts';
import { errorMessage } from '@/web/lib/errors.ts';
import { isStepUp, requestStepUp } from '@/web/lib/step-up.ts';
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  ConfirmDialog,
  KeyValue,
  RelTime,
  StatusPill,
  toast,
  useNow,
} from '@/web/ui/index.ts';
import { SETUP_COPY } from '../copy.ts';
import { useIdpActions } from '../idp-queries.ts';
import { isUnavailable, useSetupActions, useSetupStatus } from '../setup/setup-queries.tsx';
import { type Status, setupDisabled } from '../states.tsx';
import { IdpDriftCard } from './drift-card.tsx';

type Ask = 'sync' | 'rotate' | 'clear' | null;

/** The SCIM connection, its token and breaker, and the differences. */
export function SyncTab({
  status,
  busy,
  onStarted,
}: {
  status: Status;
  busy: boolean;
  onStarted: (operationId: string) => void;
}) {
  const setup = useSetupStatus();
  const { rotate } = useSetupActions();
  const { check, clearBreaker } = useIdpActions();
  const now = useNow(60_000);
  const [ask, setAsk] = useState<Ask>(null);
  const items = setup.data?.items ?? [];
  const read = !setup.isError || !isUnavailable(setup.error);
  const item = (key: SetupItemKey): SetupItem | undefined => items.find((i) => i.key === key);
  const flag = (key: SetupItemKey, yes: string, no: string): string | null =>
    !setup.data ? T.notRead : item(key)?.status === 'done' ? yes : no;
  const off = busy || setupDisabled(status);
  const left = status.budget.snapshot
    ? Math.max(0, status.budget.snapshot.limit - status.budget.snapshot.day)
    : null;
  const sync = checkNowConfirm(status.mode === 'live', left);
  const clear = clearBreakerConfirm();
  const failed = (cause: unknown) => toast.error(errorMessage(cause), SETUP_COPY.couldNotApply);
  // A step-up answer opens the shared dialog, whose Confirmed state offers this run again.
  const rotateStart = async () => {
    try {
      onStarted((await rotate.mutateAsync(false)).id);
      toast.success(T.rotated);
    } catch (cause) {
      if (!isStepUp(cause)) throw cause;
      requestStepUp({
        label: SETUP_COPY.stepUp.rotate.label,
        retry: { label: SETUP_COPY.stepUp.rotate.retry, run: () => rotateStart().catch(failed) },
      });
    }
  };
  const clearStart = async () => {
    try {
      onStarted((await clearBreaker.mutateAsync()).id);
    } catch (cause) {
      if (!isStepUp(cause)) throw cause;
      requestStepUp({
        label: SETUP_COPY.stepUp.clear.label,
        retry: { label: SETUP_COPY.stepUp.clear.retry, run: () => clearStart().catch(failed) },
      });
    }
  };
  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader
          title="SCIM"
          actions={
            <>
              <Button
                size="sm"
                variant="outline"
                iconStart={<RotateCw aria-hidden />}
                disabled={off || !read}
                onClick={() => setAsk('rotate')}
              >
                {T.rotate}
              </Button>
              <Button
                size="sm"
                iconStart={<RefreshCw aria-hidden />}
                disabled={busy || status.frozen === true || status.state !== 'ok' || left === 0}
                onClick={() => setAsk('sync')}
              >
                {T.syncNow}
              </Button>
            </>
          }
        />
        <CardBody>
          <KeyValue
            items={[
              { label: T.connection, value: flag('scim_provider', T.set, T.notSet) },
              { label: T.token, value: flag('scim_token', T.issued, T.notIssued) },
              { label: T.firstSync, value: flag('scim_sync', T.done, T.pending) },
              { label: T.mirror, value: flag('scim_mirror', T.done, T.pending) },
              {
                label: T.lastChange,
                value: status.lastScimAt ? <RelTime at={status.lastScimAt} now={now} /> : T.never,
              },
              {
                label: T.breaker,
                value: (
                  <span className="inline-flex flex-wrap items-center gap-2">
                    <StatusPill
                      status={status.breakerOpen ? 'breaker_open' : 'breaker_closed'}
                      tone={status.breakerOpen ? 'danger' : 'success'}
                    >
                      {status.breakerOpen ? T.open : T.closed}
                    </StatusPill>
                    {status.breakerOpen ? (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => setAsk('clear')}
                      >
                        {T.clear}
                      </Button>
                    ) : null}
                  </span>
                ),
              },
            ]}
          />
        </CardBody>
      </Card>
      <IdpDriftCard buddy={false} />
      <ConfirmDialog
        open={ask === 'sync'}
        onOpenChange={(o) => !o && setAsk(null)}
        title={sync.title}
        description={sync.description}
        confirmLabel={sync.confirmLabel}
        onConfirm={async () => onStarted((await check.mutateAsync(false)).id)}
      />
      <ConfirmDialog
        open={ask === 'rotate'}
        onOpenChange={(o) => !o && setAsk(null)}
        title={T.rotateConfirm.title}
        description={T.rotateConfirm.description}
        confirmLabel={T.rotateConfirm.confirmLabel}
        onConfirm={rotateStart}
      />
      <ConfirmDialog
        open={ask === 'clear'}
        onOpenChange={(o) => !o && setAsk(null)}
        title={clear.title}
        description={clear.description}
        confirmLabel={clear.confirmLabel}
        destructive
        onConfirm={clearStart}
      />
    </div>
  );
}
