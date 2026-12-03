import { CirclePause, FlaskConical, RefreshCw, Snowflake } from 'lucide-react';
import { useState } from 'react';
import { checkNowConfirm, dryRunConfirm, freezeIdpConfirm } from '@/web/lib/confirms-idp.ts';
import {
  Button,
  ConfirmDialog,
  DropdownMenuItem,
  FormDialog,
  FormField,
  MoreMenu,
  PageHeader,
  StatusPill,
  Textarea,
  toast,
  useFormErrors,
} from '@/web/ui/index.ts';
import { PAGE_COPY } from './copy.ts';
import { useIdpActions } from './idp-queries.ts';
import type { PageState, Status } from './states.tsx';

const BADGE_TONE = {
  absent: 'neutral',
  unreachable: 'danger',
  auth: 'danger',
  paused: 'warning',
  running: 'info',
  attention: 'warning',
  healthy: 'success',
} as const;

type Ask = 'check' | 'dry_run' | 'freeze' | null;

const readsLeft = (status: Status): number | null => {
  const b = status.budget.snapshot;
  return b ? Math.max(0, b.limit - b.day) : null;
};

/** Title, the state and mode badges, Check now and a menu with Pause changes. Hidden actions while absent. */
export function PolarisHeader({
  status,
  state,
  busy,
  onStarted,
}: {
  status: Status | undefined;
  state: PageState | undefined;
  /** An operation is on screen: the controls wait for it. */
  busy: boolean;
  onStarted: (operationId: string) => void;
}) {
  const { check, freeze } = useIdpActions();
  const [ask, setAsk] = useState<Ask>(null);
  const [reason, setReason] = useState('');
  const reasonCheck = useFormErrors(
    reason.trim().length >= 3 ? {} : { reason: 'Say why, in a few words.' },
  );
  const left = status ? readsLeft(status) : null;
  const live = status?.mode === 'live';
  const frozen = status?.frozen === true;
  const off = busy || frozen || left === 0 || status?.state !== 'ok';
  const run = (dryRun: boolean) => async () => {
    onStarted((await check.mutateAsync(dryRun)).id);
  };
  const checkCopy = checkNowConfirm(live, left);
  const dryCopy = dryRunConfirm(left);
  const freezeCopy = freezeIdpConfirm();
  const connected = state !== undefined && state !== 'absent';

  return (
    <>
      <PageHeader
        title={PAGE_COPY.title}
        breadcrumbs={[{ label: 'Platform' }, { label: PAGE_COPY.title }]}
        meta={
          state ? (
            <>
              <StatusPill status={`idp_state_${state}`} tone={BADGE_TONE[state]}>
                {PAGE_COPY.badge[state]}
              </StatusPill>
              {connected && status?.mode ? (
                <StatusPill status={status.mode === 'live' ? 'idp_live' : 'idp_dry_run'} />
              ) : null}
            </>
          ) : null
        }
        actions={
          connected ? (
            <>
              <Button
                iconStart={<RefreshCw aria-hidden />}
                disabled={off}
                onClick={() => setAsk('check')}
                className="max-sm:flex-1"
              >
                {PAGE_COPY.actions.check}
              </Button>
              {frozen ? (
                <Button variant="outline" iconStart={<CirclePause aria-hidden />} disabled>
                  {PAGE_COPY.actions.paused}
                </Button>
              ) : null}
              <MoreMenu>
                {live ? (
                  <DropdownMenuItem
                    disabled={busy || left === 0 || status?.state !== 'ok'}
                    onSelect={() => setAsk('dry_run')}
                  >
                    <FlaskConical aria-hidden />
                    Dry run
                  </DropdownMenuItem>
                ) : null}
                {frozen ? null : (
                  <DropdownMenuItem onSelect={() => setAsk('freeze')}>
                    <Snowflake aria-hidden />
                    {PAGE_COPY.actions.pause}
                  </DropdownMenuItem>
                )}
              </MoreMenu>
            </>
          ) : null
        }
      />
      <ConfirmDialog
        open={ask === 'check'}
        onOpenChange={(o) => !o && setAsk(null)}
        title={checkCopy.title}
        description={checkCopy.description}
        confirmLabel={checkCopy.confirmLabel}
        onConfirm={run(false)}
      />
      <ConfirmDialog
        open={ask === 'dry_run'}
        onOpenChange={(o) => !o && setAsk(null)}
        title={dryCopy.title}
        description={dryCopy.description}
        confirmLabel={dryCopy.confirmLabel}
        onConfirm={run(true)}
      />
      <FormDialog
        open={ask === 'freeze'}
        onOpenChange={(o) => !o && setAsk(null)}
        title={freezeCopy.title}
        description={freezeCopy.description}
        size="sm"
        dirty={reason.trim() !== ''}
        check={reasonCheck}
        submitLabel={PAGE_COPY.actions.pause}
        submitTone="danger"
        busy={freeze.isPending}
        onClose={() => setReason('')}
        onSubmit={async () => {
          await freeze.mutateAsync(reason.trim());
          toast.success('Polaris ID changes paused');
          setAsk(null);
        }}
      >
        {({ errors }) => (
          <FormField
            label="Reason"
            required
            error={reasonCheck.errors.reason ?? errors.reason}
            help="Recorded in the audit log."
          >
            {(control) => (
              <Textarea
                {...control}
                data-autofocus
                rows={3}
                maxLength={200}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            )}
          </FormField>
        )}
      </FormDialog>
    </>
  );
}
