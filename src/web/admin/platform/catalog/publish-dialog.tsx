import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import type { CatalogPublishHold, PublishCatalog } from '@/shared/contracts/catalog-publish.ts';
import { CATALOG_HOLD_COPY } from '@/shared/copy/catalog-hold.ts';
import { STEP_UP_ACTIONS } from '@/shared/copy/step-up-actions.ts';
import { isApiError } from '@/web/lib/errors.ts';
import { isStepUp, requestStepUp } from '@/web/lib/step-up.ts';
import { Button, toast, useWizard, WizardDialog, WizardReview } from '@/web/ui/index.ts';
import type { MatrixPlan } from './matrix-model.ts';
import { HeldDialog } from './publish-impact.tsx';
import { PublishProgress } from './publish-progress.tsx';
import {
  isPublishRunning,
  useCancelHold,
  usePublish,
  usePublishDiff,
  usePublishImpact,
  usePublishStatus,
} from './publish-queries.ts';
import {
  impactSummary,
  MOVE_LABEL,
  PUBLISH_HINTS,
  PUBLISH_STEPS,
  type PublishOptions,
  type PublishStepId,
  reviewConsequences,
  reviewSections,
  StepChanges,
  StepImpact,
  StepPrices,
  word,
} from './publish-steps.tsx';
import {
  type CatalogDraft,
  catalogKeys,
  isCatalogNotDraft,
  readVersion,
  validateVersion,
} from './queries.ts';

/** A step-up answer opens the shared dialog; its Confirmed state offers the publish again. */
const STEP_UP = STEP_UP_ACTIONS.publishCatalog;

/** Publish: changes, prices, review, then the run until it is done. */
export function PublishDialog({
  version,
  plans,
  open,
  onOpenChange,
  resume = false,
}: {
  version: number;
  plans: readonly MatrixPlan[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Opens on the run's progress: the run started before this page loaded or the dialog closed. */
  resume?: boolean;
}) {
  const client = useQueryClient();
  const [options, setOptions] = useState<PublishOptions>({ movePrices: 'none', noticeDays: 30 });
  const noticeOk =
    options.noticeDays !== null &&
    Number.isInteger(options.noticeDays) &&
    options.noticeDays >= 0 &&
    options.noticeDays <= 365;
  const [started, setStarted] = useState(resume);
  const [stale, setStale] = useState(false);
  const [held, setHeld] = useState<CatalogPublishHold | null>(null);
  const [changed, setChanged] = useState(false);
  /** After a stale etag: the diff and the checks are being read again, and Next waits for them. */
  const [refresh, setRefresh] = useState<'idle' | 'loading' | 'failed'>('idle');
  const posting = useRef(false);
  const openEtag = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (open && !started)
      openEtag.current = client.getQueryData<CatalogDraft>(catalogKeys.version(version))?.etag;
  }, [open, started, client, version]);
  const diff = usePublishDiff(version, open && !started);
  const validation = useQuery({
    queryKey: [...catalogKeys.validate(version), 'publish'],
    queryFn: () => validateVersion(version),
    enabled: open && !started,
    gcTime: 0,
  });
  const impact = usePublishImpact(version, open && !started);
  const publish = usePublish(version);
  const cancel = useCancelHold(version);
  const status = usePublishStatus(version, started);
  const run = status.data;
  const errors = validation.data?.violations.filter((v) => v.severity === 'error') ?? [];
  const changes = diff.data?.changes ?? [];
  const loading =
    refresh === 'loading' || (!diff.data && !diff.isError) || !validation.data ? 'Loading.' : '';

  const handle = (cause: unknown, again: () => unknown = finish) => {
    if (isPublishRunning(cause)) setStarted(true);
    else if (isCatalogNotDraft(cause) || (isApiError(cause) && cause.isConflict)) setStale(true);
    else if (isStepUp(cause))
      requestStepUp({ label: STEP_UP.label, retry: { label: STEP_UP.retry, run: again } });
    else toast.error(cause, 'Could not publish');
  };
  const post = (body: PublishCatalog) =>
    publish.mutate(body, {
      onSuccess: () => setStarted(true),
      onError: (cause) => handle(cause, () => post(body)),
    });

  const finish = async () => {
    if (posting.current) return;
    posting.current = true;
    setChanged(false);
    try {
      const fresh = await client.fetchQuery({
        queryKey: catalogKeys.version(version),
        queryFn: ({ signal }) => readVersion(version, signal),
        staleTime: 0,
      });
      if (fresh.etag !== openEtag.current) {
        openEtag.current = fresh.etag;
        setChanged(true);
        setRefresh('loading');
        w.go('changes');
        try {
          await Promise.all([
            client.refetchQueries({ queryKey: catalogKeys.diff(version) }, { throwOnError: true }),
            client.refetchQueries(
              { queryKey: catalogKeys.validate(version) },
              { throwOnError: true },
            ),
          ]);
          setRefresh('idle');
        } catch {
          setRefresh('failed');
        }
        return;
      }
      const result = await publish.mutateAsync({
        movePrices: options.movePrices,
        noticeDays: options.noticeDays ?? 30,
      });
      if ('held' in result) setHeld(result);
      else setStarted(true);
    } catch (cause) {
      handle(cause);
    } finally {
      posting.current = false;
    }
  };

  const w = useWizard<PublishStepId>({
    open: open && !started,
    steps: PUBLISH_STEPS.map((s) => ({
      ...s,
      summary:
        s.id === 'changes' && diff.data
          ? word(changes.length, 'change')
          : s.id === 'prices' && noticeOk
            ? `${MOVE_LABEL[options.movePrices]} · ${word(options.noticeDays ?? 0, 'day')}`
            : s.id === 'impact' && impact.data
              ? impactSummary(impact.data)
              : undefined,
    })),
    errors: {
      changes: {
        ...(loading ? { wait: loading } : {}),
        ...(diff.isError || refresh === 'failed' ? { diff: 'Could not load the changes.' } : {}),
        ...(errors.length ? { validate: errors[0]?.message } : {}),
      },
      impact: impact.isError
        ? { impact: 'Could not load the impact.' }
        : impact.data
          ? undefined
          : { wait: 'Loading.' },
      prices: noticeOk ? undefined : { noticeDays: 'Enter 0 to 365 days.' },
      review: stale ? { stale: 'This draft changed elsewhere.' } : undefined,
    },
    hints: PUBLISH_HINTS,
    fieldStep: {},
    onFinish: finish,
  });

  const settle = () => void client.invalidateQueries({ queryKey: catalogKeys.all });
  const close = () => {
    if (run?.status === 'done') settle();
    setStarted(resume);
    setStale(false);
    setHeld(null);
    setChanged(false);
    setRefresh('idle');
    setOptions({ movePrices: 'none', noticeDays: 30 });
    onOpenChange(false);
  };
  const reload = () => {
    settle();
    setStale(false);
    close();
  };
  // A retry resumes the run with the options it began with.
  const retry = () => {
    if (run && !publish.isPending) post({ movePrices: run.movePrices, noticeDays: run.noticeDays });
  };

  return (
    <>
      <WizardDialog
        open={open && !started && !held}
        onOpenChange={(o) => (o ? undefined : close())}
        title="Publish"
        wizard={w}
        finishLabel="Publish"
        busy={publish.isPending}
        notice={
          stale ? (
            <div role="alert" className="flex items-center gap-2 text-sm text-danger">
              <span>This draft changed elsewhere. Reload to continue.</span>
              <Button size="sm" onClick={reload}>
                Reload
              </Button>
            </div>
          ) : changed ? (
            <p role="alert" className="text-sm text-danger">
              This draft changed. Review it again.
            </p>
          ) : undefined
        }
      >
        {w.id === 'changes' ? (
          <StepChanges
            diff={refresh === 'idle' ? diff.data : undefined}
            loading={!!loading}
            failed={diff.isError || refresh === 'failed'}
            errors={errors}
            plans={plans}
          />
        ) : null}
        {w.id === 'impact' ? (
          <StepImpact
            impact={impact.data}
            loading={impact.isPending}
            failed={impact.isError}
            plans={plans}
          />
        ) : null}
        {w.id === 'prices' ? (
          <StepPrices
            options={options}
            onChange={setOptions}
            noticeError={noticeOk ? undefined : 'Enter 0 to 365 days.'}
            onCommit={w.next}
          />
        ) : null}
        {w.id === 'review' ? (
          <WizardReview
            onEdit={w.go}
            sections={reviewSections(changes, plans, options, impact.data)}
            consequences={reviewConsequences(changes, options, impact.data)}
          />
        ) : null}
      </WizardDialog>
      <HeldDialog
        open={open && held !== null}
        onClose={close}
        scheduledFor={held?.scheduledFor ?? 0}
        cancelling={cancel.isPending}
        onCancel={() =>
          cancel.mutate(undefined, {
            onSuccess: () => {
              toast.success(CATALOG_HOLD_COPY.cancelled);
              close();
            },
            onError: (cause) => {
              if (!isStepUp(cause)) toast.error(cause, 'Could not cancel');
            },
          })
        }
      />
      <PublishProgress
        version={version}
        open={open && started}
        onClose={close}
        run={run}
        error={status.error}
        onReloadStatus={() => status.refetch()}
        onRetry={retry}
        retrying={publish.isPending}
        locked={run?.status === 'running'}
      />
    </>
  );
}
