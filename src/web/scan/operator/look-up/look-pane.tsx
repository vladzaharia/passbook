import { RotateCw, SearchX } from 'lucide-react';
import { useEffect, useState } from 'react';
import { scanLine } from '../../../../shared/copy/scan.ts';
import { reasonHeadline } from '../../../../shared/copy/scan-headline.ts';
import { LOOK_COPY } from '../../../../shared/copy/scan-operator-look.ts';
import { Button } from '../../../ui/button.tsx';
import type { ScanApi } from '../../api/scan-api.ts';
import type { LookView } from '../../machine/identify-state.ts';
import type { ScanRuntime } from '../../platform/runtime.ts';
import { sessionTime } from '../../ui/session-time.ts';
import type { Command } from '../keys.ts';
import { IdentityCard } from './identity-card.tsx';
import { allowedPasses, checkInTarget, type OfflineKind, offlineKind } from './look-model.ts';
import { QuickNote } from './quick-note.tsx';
import './look-state.css';
import './look-up.css';

const S = LOOK_COPY.state;

const OFFLINE_LINE: Record<OfflineKind, string> = {
  listed: S.offlineListed,
  unlisted: S.offlineUnlisted,
  voided: S.offlineVoided,
  removed: S.offlineRemoved,
  nolist: S.offlineNoList,
};

/** What a Look up shows in the record pane: the person, a miss, a refusal, or why there is nothing. */
export function LookPane({
  view,
  suggestions,
  online,
  api,
  runtime,
  timeZone,
  keys,
  recordKeys,
  onCheckIn,
}: {
  view: LookView;
  suggestions: readonly string[];
  online: boolean;
  api: Pick<ScanApi, 'addNote'>;
  runtime: Pick<ScanRuntime, 'notes' | 'emit'>;
  timeZone: string | undefined;
  keys: boolean;
  recordKeys: { current: ((command: Command) => boolean) | null };
  onCheckIn: (passId: string) => void;
}) {
  const [noting, setNoting] = useState(false);
  const record = view.s === 'record' ? (view.result.record ?? null) : null;
  const resultId = view.s === 'record' ? view.result.id : null;
  // A new look starts with the note line shut.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the result id is the trigger
  useEffect(() => setNoting(false), [resultId]);
  const target = record ? checkInTarget(record) : null;
  const first = record?.passes[0]?.passId ?? null;
  const several = record ? allowedPasses(record).length > 1 : false;
  useEffect(() => {
    recordKeys.current = (command) => {
      if (command.c === 'primary' && target) {
        onCheckIn(target);
        return true;
      }
      // Several passes could check in: Enter does not choose one, it moves to the first button.
      if (command.c === 'primary' && several) {
        document.querySelector<HTMLElement>('[data-look-check]')?.focus();
        return true;
      }
      if (command.c === 'note' && first) {
        setNoting(true);
        return true;
      }
      return false;
    };
    return () => {
      recordKeys.current = null;
    };
  }, [recordKeys, target, several, first, onCheckIn]);

  if (view.s === 'checking') {
    return (
      <p className="op-checking" role="status">
        {S.checking}
      </p>
    );
  }
  if (view.s === 'failed') {
    return (
      <section className="lk-card lk-state" role="alert">
        <SearchX aria-hidden />
        <h2 data-operator-heading tabIndex={-1}>
          {S.failed}
        </h2>
        <p>{reasonHeadline(view.reason)}</p>
        <Button
          variant="outline"
          iconStart={<RotateCw aria-hidden />}
          onClick={() => runtime.emit(view.input)}
        >
          {S.retry}
        </Button>
      </section>
    );
  }
  if (view.s === 'offline') {
    const kind = offlineKind(view.look);
    return (
      <section className="lk-card lk-state" role="status">
        <SearchX aria-hidden />
        <h2 data-operator-heading tabIndex={-1}>
          {S.offline}
        </h2>
        <p>
          {OFFLINE_LINE[kind]}
          {kind === 'listed' && view.look.state
            ? ` · ${view.look.state === 'in' ? S.offlineIn : S.offlineOut}`
            : ''}
        </p>
        {view.look.listAt !== null ? (
          <small>
            {scanLine(S.offlineAsOf, { time: sessionTime(view.look.listAt, timeZone) })}
          </small>
        ) : null}
      </section>
    );
  }
  const { result } = view;
  if (result.outcome !== 'identified' || !record) {
    return (
      <section className="lk-card lk-state" role="status">
        <SearchX aria-hidden />
        <h2 data-operator-heading tabIndex={-1}>
          {result.outcome === 'refused' && result.reason
            ? reasonHeadline(result.reason)
            : S.notFound}
        </h2>
      </section>
    );
  }
  return (
    <IdentityCard
      record={record}
      at={result.at}
      timeZone={timeZone}
      keys={keys}
      noting={noting}
      onCheckIn={onCheckIn}
      onNote={() => setNoting(true)}
    >
      {noting && first ? (
        <QuickNote
          passId={first}
          suggestions={suggestions}
          online={online}
          api={api}
          runtime={runtime}
          onClose={() => setNoting(false)}
        />
      ) : null}
    </IdentityCard>
  );
}
