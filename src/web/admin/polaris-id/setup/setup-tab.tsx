import { FlaskConical, Play } from 'lucide-react';
import { useEffect, useState } from 'react';
import { SETUP_ACTIONS, type SetupItem } from '@/shared/contracts/idp-setup.ts';
import { issueText } from '@/shared/copy/idp-platform.ts';
import { ApiError, errorMessage, UserMessageError } from '@/web/lib/errors.ts';
import { isStepUp, requestStepUp } from '@/web/lib/step-up.ts';
import {
  Button,
  Card,
  CardBody,
  ConfirmDialog,
  ListRows,
  SkeletonRows,
  toast,
} from '@/web/ui/index.ts';
import { QueryFailed } from '@/web/ui/query-failed.tsx';
import { PAGE_COPY, SETUP_COPY, SETUP_STEPS } from '../copy.ts';
import { IssueAction } from '../overview/issues-card.tsx';
import { AbsentState, type Status, setupDisabled } from '../states.tsx';
import { isUnavailable, useSetupActions, useSetupStatus } from './setup-queries.tsx';
import { SetupRow } from './setup-rows.tsx';

const isAction = (item: SetupItem) => (SETUP_ACTIONS as readonly string[]).includes(item.key);
/** The count the server sends in its sentence: "3 accounts must verify…". */
const countIn = (message: string): number | null => {
  const n = /^(\d+)\s/.exec(message)?.[1];
  return n ? Number(n) : null;
};

function Facts({ status }: { status: Status }) {
  const live = status.mode === 'live';
  return (
    <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
      <div className="flex gap-1.5">
        <dt className="text-fg-muted">{SETUP_COPY.changes}:</dt>
        <dd className="text-fg">{SETUP_COPY.sent}</dd>
      </div>
      <div className="flex gap-1.5">
        <dt className="text-fg-muted">{SETUP_COPY.members}:</dt>
        <dd className="text-fg">{live ? SETUP_COPY.sent : SETUP_COPY.notSent}</dd>
      </div>
    </dl>
  );
}

/** What stops the whole run, one row each, with the action that clears it. */
function Blockers({ status }: { status: Status }) {
  return (
    <ListRows label="Blocking set up">
      {status.setupBlock.map((raw) => {
        const [code = raw, role = null] = raw.split(':');
        const issue = status.issues.find((i) => i.code === code) ?? {
          code,
          role,
          severity: 'blocks_setup' as const,
          fix: 'owner' as const,
        };
        return (
          <li
            key={raw}
            className="flex min-h-11 items-center gap-3 py-2.5 first:pt-0 last:pb-0 max-sm:flex-wrap"
          >
            <span className="min-w-0 flex-1 text-sm text-fg">
              {code === 'binding_outdated' ? PAGE_COPY.banner.outdated : issueText(code, role)}
            </span>
            <IssueAction issue={issue} origin={status.origin} onSetup={() => undefined} />
          </li>
        );
      })}
    </ListRows>
  );
}

/**
 * Set up as a guided run: the steps with what each will change, then Preview (a dry run) and Apply.
 * Apply asks first, carries the count of unverified accounts it was shown, and a step-up answer opens
 * the shared dialog, whose Confirmed state offers the run again.
 */
export function SetupTab({
  status,
  busy,
  onStarted,
}: {
  status: Status;
  /** An operation is on screen: the controls wait for it. */
  busy: boolean;
  onStarted: (operationId: string) => void;
}) {
  const setup = useSetupStatus();
  const { setup: start } = useSetupActions();
  const [ask, setAsk] = useState(false);
  const [seen, setSeen] = useState<number | null>(null);
  // A fresh read replaces the count an earlier refusal left behind.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the timestamp is the trigger
  useEffect(() => setSeen(null), [setup.dataUpdatedAt]);
  if (isUnavailable(setup.error)) return <AbsentState />;
  const items = setup.data?.items ?? [];
  const steps = SETUP_STEPS.flatMap((key) => items.find((i) => i.key === key) ?? []);
  const signup = items.find((i) => i.key === 'signup_settings');
  const todo = items.some((i) => i.status === 'needed' && isAction(i));
  const blocked =
    status.setupBlock.length > 0 || items.some((i) => i.status === 'blocked' && !i.owner);
  const off = busy || setupDisabled(status);
  const signupTodo = signup?.status === 'needed';
  const unverified = seen ?? signup?.counts?.unverifiedUsers ?? 0;

  const run = (dryRun: boolean) => async () => {
    try {
      const op = await start.mutateAsync({
        dryRun,
        ...(!dryRun && signupTodo ? { acceptUnverified: unverified } : {}),
      });
      onStarted(op.id);
      return true;
    } catch (cause) {
      if (isStepUp(cause)) {
        const T = dryRun ? SETUP_COPY.stepUp.preview : SETUP_COPY.stepUp.apply;
        requestStepUp({ label: T.label, retry: { label: T.retry, run: () => again(dryRun) } });
        return false;
      }
      if (cause instanceof ApiError && cause.code === 'IDP_SETUP_UNVERIFIED') {
        const n = countIn(cause.message) ?? unverified;
        setSeen(n);
        throw new UserMessageError(SETUP_COPY.unverified(n));
      }
      throw cause;
    }
  };
  async function again(dryRun: boolean) {
    try {
      if ((await run(dryRun)()) && !dryRun) toast.success(SETUP_COPY.applied);
    } catch (cause) {
      toast.error(
        errorMessage(cause),
        dryRun ? SETUP_COPY.couldNotPreview : SETUP_COPY.couldNotApply,
      );
    }
  }
  const preview = () => again(true);
  const body =
    unverified > 0 && signupTodo
      ? `${SETUP_COPY.confirmBody} ${SETUP_COPY.unverified(unverified)}`
      : SETUP_COPY.confirmBody;

  return (
    <Card>
      <CardBody className="flex flex-col gap-4">
        <Facts status={status} />
        <div className="flex flex-wrap items-center gap-2 max-sm:[&>button]:flex-1">
          <Button
            iconStart={<FlaskConical aria-hidden />}
            disabled={off || blocked}
            loading={busy || (start.isPending && start.variables?.dryRun !== false)}
            onClick={() => void preview()}
          >
            {busy ? SETUP_COPY.running : SETUP_COPY.preview}
          </Button>
          <Button
            variant="outline"
            iconStart={<Play aria-hidden />}
            disabled={off || !todo || blocked}
            onClick={() => setAsk(true)}
          >
            {SETUP_COPY.apply}
          </Button>
        </div>
        {status.setupBlock.length > 0 ? (
          <Blockers status={status} />
        ) : setup.isPending ? (
          <SkeletonRows label="Loading set up" rows={steps.length || 8} />
        ) : setup.isError ? (
          <QueryFailed
            error={setup.error}
            subject="Set up"
            onRetry={() => setup.refetch()}
            compact
          />
        ) : (
          <ListRows label="Set up" className="wl-stagger">
            {steps.map((item, n) => (
              <SetupRow key={item.key} item={item} n={n} origin={status.origin} />
            ))}
          </ListRows>
        )}
      </CardBody>
      <ConfirmDialog
        open={ask}
        onOpenChange={(open) => {
          setAsk(open);
          if (!open) setSeen(null);
        }}
        title={SETUP_COPY.confirmTitle}
        description={body}
        confirmLabel={SETUP_COPY.confirmLabel}
        onConfirm={async () => {
          if (await run(false)()) toast.success(SETUP_COPY.applied);
        }}
      />
    </Card>
  );
}
