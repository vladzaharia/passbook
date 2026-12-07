import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Check, Undo2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { AI_ABOUT_CREATE, AI_UI, aiLinksReply } from '../../../shared/copy/assistant-ui.ts';
import { api } from '../../lib/api.ts';
import { useOrgScope } from '../../lib/org-filter.tsx';
import { orgPath } from '../../lib/scope.ts';
import { markCreated } from '../../ui/created-callout.tsx';
import { detailError } from '../../ui/detail-error.tsx';
import {
  Button,
  ConfirmDialog,
  CreditChip,
  PageHeader,
  SkeletonDetail,
  StateView,
  toast,
  WizardFrame,
  type WizardStaged,
} from '../../ui/index.ts';
import { templateKeys } from '../templates/keys.ts';
import { isLive, useAssistantStatus, useRun, useRunEnded, useStartRun, useStopRun } from './api.ts';
import { BuildAside, BuildStep } from './build-step.tsx';
import { creditsLeft } from './credits.ts';
import { DescribeStep } from './describe-step.tsx';
import { HideAskBuddy } from './hide-ask-buddy.tsx';
import { Outcome } from './outcome.tsx';
import { ResultStep } from './result-step.tsx';

type StepId = 'describe' | 'build' | 'review';

/** The create flow: Describe, Build, Review, as one page wizard. */
export function DescribePage() {
  const scope = useOrgScope();
  const orgId = scope.orgId;
  const canAuthor = scope.membership?.capabilities.includes('templates:author') ?? false;
  const navigate = useNavigate();
  const qc = useQueryClient();
  const status = useAssistantStatus(canAuthor ? orgId : undefined);
  const [text, setText] = useState('');
  const [images, setImages] = useState<File[]>([]);
  const [runId, setRunId] = useState<string>();
  const [stopping, setStopping] = useState(false);
  const [overing, setOvering] = useState(false);
  const run = useRun(runId);
  const start = useStartRun(orgId);
  const stop = useStopRun(runId);
  const ended = useRunEnded();
  const data = run.data;
  const endedBefore = useRef(false);
  useEffect(() => {
    if (data && !isLive(data.status) && !endedBefore.current) {
      endedBefore.current = true;
      ended();
    }
    if (!data || isLive(data.status)) endedBefore.current = false;
  }, [data, ended]);
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/api/v1/templates/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: templateKeys.all }),
  });

  const header = (
    <PageHeader
      title={AI_UI.title}
      breadcrumbs={[
        { label: 'Templates', to: orgId ? orgPath(orgId, '/templates') : undefined },
        { label: AI_UI.title },
      ]}
    />
  );
  if (scope.isLoading || (canAuthor && status.isPending)) {
    return (
      <>
        {header}
        <SkeletonDetail label="Loading" />
      </>
    );
  }
  if (!orgId || !canAuthor) {
    return (
      <>
        {header}
        <StateView state="no-access" art="lock" title="Choose an authorized organization" />
      </>
    );
  }
  if (status.isError)
    return detailError(status, { header, entity: 'template', to: '/admin/templates' });
  const st = status.data;
  if (!st || st.reason === 'no_key' || st.reason === 'platform_off' || st.reason === 'org_off') {
    return (
      <>
        {header}
        <StateView state="empty" art="lock" title="Ask Buddy is off" />
      </>
    );
  }

  const live = data ? isLive(data.status) : false;
  const done = data?.status === 'done' && data.resultTemplateId !== null;
  const index = !runId ? 0 : done ? 2 : 1;
  const reset = () => {
    setRunId(undefined);
    endedBefore.current = false;
  };
  const toTemplates = () => void navigate({ to: orgPath(orgId, '/templates') });
  const create = () =>
    start.mutate(
      { message: text.trim() },
      {
        onSuccess: (r) => setRunId(r.runId),
        onError: (e) => toast.error(e, 'Could not start'),
      },
    );
  const confirmLinks = (links: readonly string[], threadId: string) =>
    start.mutate(
      { message: aiLinksReply(links), threadId },
      {
        onSuccess: (r) => setRunId(r.runId),
        onError: (e) => toast.error(e, 'Could not add the links'),
      },
    );

  const chip = <CreditChip about={AI_ABOUT_CREATE} limit={st.credits.limit} left={null} />;
  const bar =
    index === 0 ? (
      <Button variant="ghost" onClick={toTemplates}>
        Cancel
      </Button>
    ) : index === 1 && live ? (
      <>
        <Button variant="ghost" className="me-auto" onClick={() => setStopping(true)}>
          {AI_UI.stop}
        </Button>
        {chip}
      </>
    ) : index === 1 ? (
      <Button variant="ghost" iconStart={<Undo2 aria-hidden />} onClick={reset}>
        Back
      </Button>
    ) : index === 2 && data?.resultTemplateId ? (
      <>
        <Button
          variant="ghost"
          className="me-auto"
          iconStart={<Undo2 aria-hidden />}
          onClick={() => setOvering(true)}
        >
          {AI_UI.startOver}
        </Button>
        <Button
          iconStart={<Check aria-hidden />}
          onClick={() => {
            markCreated(`template:${data.resultTemplateId}`, 'fromBlueprint');
            void navigate({
              to: orgPath(orgId, `/templates/${data.resultTemplateId}`),
              replace: true,
            });
          }}
        >
          {AI_UI.useThis}
        </Button>
      </>
    ) : undefined;

  const defs = [
    {
      id: 'describe',
      title: AI_UI.steps.describe,
      heading: AI_UI.heading,
      ...(runId ? { summary: text.trim().slice(0, 40) } : {}),
    },
    {
      id: 'build',
      title: AI_UI.steps.build,
      heading: AI_UI.building,
      ...(done && data ? { summary: AI_UI.creditsShort(data.credits.charged) } : {}),
    },
    { id: 'review', title: AI_UI.steps.review, heading: AI_UI.ready },
  ] as const;
  const wizard: WizardStaged<StepId> = {
    steps: defs.map((d, i) => ({
      ...d,
      state: i === index ? 'current' : i < index ? 'done' : 'todo',
    })),
    mode: 'create',
    index,
    id: defs[index].id,
    last: index === 2,
    finishing: false,
    motion: { key: index, direction: 1 },
    formError: undefined,
    go: () => undefined,
  };

  return (
    <>
      <WizardFrame
        title={AI_UI.title}
        wizard={wizard}
        bar={bar}
        onCancel={toTemplates}
        {...(data && (index === 2 || (index === 1 && live))
          ? { aside: <BuildAside run={data} />, asideLabel: AI_UI.preview }
          : {})}
      >
        {index === 0 ? (
          <div className="flex flex-col gap-4">
            <DescribeStep
              orgId={orgId}
              status={st}
              text={text}
              onText={setText}
              images={images}
              onImages={setImages}
              onCreate={create}
              creating={start.isPending}
            />
            <HideAskBuddy onClose={toTemplates} />
          </div>
        ) : run.isError && !data ? (
          detailError(run, { entity: 'template', to: '/admin/templates' })
        ) : !data ? (
          <SkeletonDetail label="Loading" />
        ) : done ? (
          <ResultStep run={data} orgId={orgId} left={creditsLeft(st)} limit={st.credits.limit} />
        ) : live ? (
          <BuildStep run={data} />
        ) : (
          <Outcome
            run={data}
            onRetry={() => {
              reset();
              create();
            }}
            onEdit={reset}
            onConfirmLinks={() => confirmLinks(data.links, data.threadId)}
            confirming={start.isPending}
            onBlueprint={() => void navigate({ to: orgPath(orgId, '/blueprints') })}
          />
        )}
      </WizardFrame>
      <ConfirmDialog
        open={stopping}
        onOpenChange={setStopping}
        title={AI_UI.stopTitle}
        description={AI_UI.stopBody}
        cancelLabel={AI_UI.keepBuilding}
        confirmLabel={AI_UI.stopRun}
        destructive
        onConfirm={() => stop.mutateAsync().then(() => undefined)}
      />
      <ConfirmDialog
        open={overing}
        onOpenChange={setOvering}
        title={AI_UI.startOverTitle}
        description={AI_UI.startOverBody}
        cancelLabel={AI_UI.keepIt}
        confirmLabel={AI_UI.startOver}
        destructive
        onConfirm={async () => {
          if (data?.resultTemplateId) await remove.mutateAsync(data.resultTemplateId);
          reset();
        }}
      />
    </>
  );
}
