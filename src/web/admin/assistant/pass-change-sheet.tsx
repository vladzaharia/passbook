import { Check, Sparkles } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { AI_ABOUT_CHANGE, AI_CHANGE, AI_UI } from '../../../shared/copy/assistant-ui.ts';
import { isApiError } from '../../lib/errors.ts';
import { getMode } from '../../lib/mode.ts';
import {
  Button,
  ConfirmDialog,
  CreditChip,
  Sheet,
  SheetContent,
  Skeleton,
  Textarea,
  toast,
} from '../../ui/index.ts';
import { isLive, useAssistantStatus, useRun, useRunEnded, useStopRun } from './api.ts';
import { useApplyChange, useStartPassChange } from './change-api.ts';
import { Asked, ChangeOutcome, ChangeRunning, GateNote } from './change-parts.tsx';
import { creditsLeft, gateOf } from './credits.ts';
import { HideAskBuddy } from './hide-ask-buddy.tsx';
import { PassChangeCompare } from './pass-change-compare.tsx';
import { PrivacyNote } from './privacy-note.tsx';

/** "Change it" on a Test pass: ask, watch, compare fields, apply. Applies only from Test mode. */
export function PassChangeSheet({
  passId,
  orgId,
  open,
  onOpenChange,
}: {
  passId: string;
  orgId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const status = useAssistantStatus(orgId);
  const [text, setText] = useState('');
  const [runId, setRunId] = useState<string>();
  const [asked, setAsked] = useState('');
  const [stopping, setStopping] = useState(false);
  const [stale, setStale] = useState(false);
  const run = useRun(runId);
  const start = useStartPassChange(orgId, passId);
  const stop = useStopRun(runId);
  const apply = useApplyChange(orgId);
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

  const st = status.data;
  const gate = st ? gateOf(st) : null;
  const left = st ? creditsLeft(st) : null;
  const limit = st?.credits.limit ?? null;
  const timeZone = st?.credits.timeZone ?? 'America/Los_Angeles';
  const reset = () => {
    setRunId(undefined);
    setStale(false);
    endedBefore.current = false;
  };
  const go = (message: string) => {
    setAsked(message);
    setStale(false);
    start.mutate(
      { message },
      {
        onSuccess: (r) => setRunId(r.runId),
        onError: (e) => toast.error(e, AI_CHANGE.pass.startFailed),
      },
    );
  };
  const live = data ? isLive(data.status) : false;
  const proposal =
    data?.status === 'proposal' &&
    data.proposal?.kind === 'pass' &&
    data.proposal.changes.length > 0;
  const chip = (
    <CreditChip
      about={AI_ABOUT_CHANGE}
      left={left}
      limit={limit}
      {...(st ? { resetsAt: st.credits.resetsAt, timeZone } : {})}
    />
  );
  const used = data ? <CreditChip used={data.credits.charged} left={left} limit={limit} /> : null;
  const onApply = () => {
    if (!data) return;
    if (getMode() !== 'test') {
      toast.error(new Error(AI_CHANGE.pass.testOnly), AI_CHANGE.pass.testOnly);
      return;
    }
    apply.mutate(data.id, {
      onSuccess: () => {
        toast.success(AI_CHANGE.applied);
        reset();
        setText('');
        onOpenChange(false);
      },
      onError: (e) => {
        if (isApiError(e) && e.code === 'AI_PROPOSAL_STALE') setStale(true);
        else toast.error(e, 'Could not apply');
      },
    });
  };

  const footer = !runId ? (
    <div className="flex w-full flex-wrap items-center justify-between gap-2">
      {chip}
      <Button
        iconStart={<Sparkles aria-hidden />}
        loading={start.isPending}
        aria-disabled={!text.trim() || gate?.kind !== 'ok' || undefined}
        onClick={() => text.trim() && gate?.kind === 'ok' && go(text.trim())}
      >
        {AI_CHANGE.change}
      </Button>
    </div>
  ) : live ? (
    <div className="flex w-full flex-wrap items-center justify-between gap-2">
      <Button variant="ghost" onClick={() => setStopping(true)}>
        {AI_UI.stop}
      </Button>
      {chip}
    </div>
  ) : proposal && !stale ? (
    <div className="flex w-full flex-wrap items-center justify-end gap-2">
      <span className="me-auto">{used}</span>
      <Button variant="outline" onClick={reset}>
        {AI_CHANGE.discard}
      </Button>
      <Button iconStart={<Check aria-hidden />} loading={apply.isPending} onClick={onApply}>
        {AI_CHANGE.apply}
      </Button>
    </div>
  ) : data ? (
    <div className="flex w-full flex-wrap items-center justify-end gap-2">
      <Button variant="outline" onClick={reset}>
        {AI_CHANGE.discard}
      </Button>
      {stale ? (
        <Button
          onClick={() => {
            reset();
            setText(asked);
          }}
        >
          {AI_CHANGE.pass.startOver}
        </Button>
      ) : (
        <Button onClick={() => go(asked)}>{AI_UI.tryAgain}</Button>
      )}
    </div>
  ) : undefined;

  return (
    <>
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent title={AI_CHANGE.title} size="md" footer={footer}>
          <div className="flex min-w-0 flex-col gap-4 p-4">
            {!runId ? (
              <>
                {st ? <GateNote status={st} orgId={orgId} /> : null}
                <Textarea
                  aria-label={AI_CHANGE.label}
                  rows={4}
                  maxLength={4000}
                  value={text}
                  disabled={gate !== null && gate.kind !== 'ok'}
                  placeholder={AI_CHANGE.pass.placeholder}
                  onChange={(e) => setText(e.target.value)}
                />
                <PrivacyNote />
                <ul className="m-0 flex list-none flex-wrap gap-2 p-0" aria-label="Examples">
                  {AI_CHANGE.pass.chips.map((c) => (
                    <li key={c}>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={gate?.kind !== 'ok'}
                        onClick={() => setText((t) => (t ? `${t}. ${c}` : c))}
                      >
                        {c}
                      </Button>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <>
                <Asked text={asked} />
                {!data ? (
                  <Skeleton aria-hidden className="h-32 w-full" />
                ) : live ? (
                  <ChangeRunning run={data} />
                ) : proposal && !stale ? (
                  <PassChangeCompare run={data} />
                ) : (
                  <ChangeOutcome
                    run={data}
                    stale={stale}
                    staleCopy={AI_CHANGE.pass.stale}
                    empty={data.status === 'done' || data.status === 'proposal'}
                  />
                )}
              </>
            )}
          </div>
          {runId ? null : (
            <div className="p-4 pt-0">
              <HideAskBuddy onClose={() => onOpenChange(false)} />
            </div>
          )}
        </SheetContent>
      </Sheet>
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
    </>
  );
}
