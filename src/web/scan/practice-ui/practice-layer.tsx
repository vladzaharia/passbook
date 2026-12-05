import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PracticeProgress, PracticeRound } from '../../../shared/contracts/scan-practice.ts';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { PRESET_COPY } from '../../../shared/copy/scan-practice.ts';
import { getMode } from '../../lib/mode.ts';
import type { ScanApi } from '../api/scan-api.ts';
import type { ScanState } from '../machine/types.ts';
import type { KeyValue } from '../offline/wipe.ts';
import { practiceCalls } from '../practice/api.ts';
import { stepsFor } from '../practice/steps.ts';
import { createProgressSync, type QueuedUpdate } from '../practice/sync.ts';
import { createSeenNotes, type SeenNote } from '../practice/triggers.ts';
import { usePractice } from '../practice/use-practice.ts';
import { approvalHeld, canApprove } from './approval.ts';
import { usePracticeBridge } from './bridge.ts';
import { Coach } from './coach.tsx';
import type { CoachMenuAction } from './coach-menu.tsx';
import { useShowMe } from './coach-ring.tsx';
import { COACH_EXTRA_COPY } from './copy.ts';
import { Finish } from './finish.tsx';
import { FirstRealNote } from './first-real-note.tsx';
import { HeldCoach } from './held-coach.tsx';
import { Intro } from './intro.tsx';
import { kitHas, type PracticeKit, presetOf } from './kit.ts';
import { NoPrintout } from './no-printout.tsx';
import { namespacedKeyValue } from './persist.ts';
import { StartExtra } from './start-extra.tsx';
import { coachView, type StepBefore } from './view.ts';
import './practice-sheets.css';

type Sheet = 'intro' | 'approval' | 'noprintout' | null;
const UNDO_MINUTES = 5;
// SK2 serves the kit's codes and page numbers; until then no code is in the kit and none is shown.
const useKit = (): PracticeKit | null => null;

/** Mounts the practice layer on the real scanner: coach, offer, finish, Start row, chip and note. */
export function usePracticeLayer({
  api,
  session,
  s,
  now,
  store: persistent,
}: {
  api: ScanApi;
  session: ScanSession;
  s: ScanState;
  now: () => number;
  /** The scanner's persistent key-value store (`runtime.rollCallQueue`, the `meta` store). */
  store: KeyValue;
}) {
  const mode = session.scanner?.mode ?? getMode();
  const kit = useKit();
  const staffId = session.staff?.id ?? 'device';
  // The sync and the seen notes outlive a Switch staff: they read the current staff member, never the first.
  const staffRef = useRef(session.staff?.id);
  staffRef.current = session.staff?.id;
  const calls = useMemo(() => practiceCalls(api.request), [api]);
  const sync = useMemo(
    () =>
      createProgressSync({
        api: calls,
        kv: namespacedKeyValue<QueuedUpdate>(persistent, 'progress'),
        now,
        staffId: () => staffRef.current,
      }),
    [calls, persistent, now],
  );
  const seen = useMemo(
    () => createSeenNotes(namespacedKeyValue<SeenNote>(persistent, 'seen'), staffId),
    [persistent, staffId],
  );
  // Every round's row in one call: Scanner hydrates the store, the rest read "practised" and Continue.
  const rows = useRef<readonly PracticeProgress[]>([]);
  const [practised, setPractised] = useState(false);
  const progress = useMemo(
    () => ({
      load: async () => {
        const all = await calls.getProgress();
        rows.current = all;
        setPractised(all.some((r) => r.round === 'approval' && r.state === 'practised'));
        return all;
      },
    }),
    [calls],
  );
  const inKit = useCallback((code: string) => kitHas(kit, code), [kit]);
  const casey = kit?.codes.p6;
  const isCasey = useCallback((code: string) => Boolean(casey) && code === casey, [casey]);
  const { snapshot: snap, store } = usePractice({
    sync,
    now,
    mode: mode === 'test' ? 'test' : 'live',
    inKit,
    seen,
    progress,
  });
  const [sheet, setSheet] = useState<Sheet>(null);
  const [from, setFrom] = useState<'intro' | 'approval'>('intro');
  const noPrintout = (of: 'intro' | 'approval') => () => {
    setFrom(of);
    setSheet('noprintout');
  };
  const [finished, setFinished] = useState(false);
  // Whether the Your call verdict offered Let in; the consequence line differs when it did not.
  const letInOffered = useRef(true);
  const onCall = useCallback((offered: boolean) => {
    letInOffered.current = offered;
  }, []);
  usePracticeBridge(store, s, now, session.staff?.id, mode === 'test', onCall, isCasey);
  const status = snap.run.status;
  const doneRound = snap.run.round;
  useEffect(() => {
    if (status !== 'finished') return;
    setFinished(true);
    // The server row is practised now: Continue must not point at it, and the offer becomes a replay.
    rows.current = rows.current.map((r) =>
      r.round === doneRound
        ? { ...r, state: 'practised', run: null, currentStep: null, chapter: null }
        : r,
    );
    if (doneRound === 'approval') setPractised(true);
  }, [status, doneRound]);
  const stepId = snap.step?.id ?? null;
  const answer = snap.run.lastAnswer;
  const [before, setBefore] = useState<StepBefore | null>(null);
  const last = useRef<StepBefore | null>(null);
  useEffect(() => {
    const was = last.current;
    last.current = stepId ? { id: stepId, answer, noLetIn: !letInOffered.current } : null;
    setBefore(was && stepId && was.id !== stepId && status === 'running' ? was : null);
  }, [stepId, answer, status]);
  const view = kit
    ? coachView(
        snap,
        snap.run.round === 'approval'
          ? COACH_EXTRA_COPY.approvalScenario
          : PRESET_COPY[presetOf(kit)].scanner,
        UNDO_MINUTES,
        before,
      )
    : null;
  const busy = s.loop.s === 'verdict' || s.loop.s === 'checking' || Boolean(s.overlay || s.block);
  const menu = (a: CoachMenuAction) => {
    const t = now();
    if (a === 'skip') store.dispatch({ type: 'skip', now: t });
    else if (a === 'pause') store.dispatch({ type: 'pause', now: t });
    else store.dispatch({ type: 'end' });
  };
  const start = (resume: boolean, round: PracticeRound = 'scanner') => {
    setSheet(null);
    store.hydrate(rows.current, round);
    store.startRun({ round, run: 'round', resume });
  };
  const approval = canApprove(session) && kit && snap.available;
  const held = snap.run.round === 'approval' && approvalHeld(s);
  useShowMe(view?.beats.find((b) => !b.done)?.action ?? null);
  const paused = status === 'paused' && Boolean(kit);
  const coachCard = view ? (
    <Coach
      view={view}
      kit={kit}
      compact={busy}
      onNext={() => store.dispatch({ type: 'exit', exit: 'next', now: now() })}
      onMenu={menu}
    />
  ) : null;
  return {
    coach:
      view && coachCard ? (
        held ? (
          <HeldCoach view={view}>{coachCard}</HeldCoach>
        ) : (
          coachCard
        )
      ) : paused ? (
        <button
          type="button"
          className="scan-coach scan-coach-btn"
          onClick={() => store.dispatch({ type: 'resume', now: now() })}
        >
          {COACH_EXTRA_COPY.resumed}
        </button>
      ) : snap.firstRealNote && !busy ? (
        <FirstRealNote reason={snap.firstRealNote} onDismiss={store.dismissNote} />
      ) : null,
    layer: (
      <>
        {sheet === 'intro' ? (
          <Intro
            stepIds={stepsFor('round', 'scanner')}
            onStart={() => start(false)}
            onClose={() => setSheet(null)}
            onNoPrintout={noPrintout('intro')}
          />
        ) : null}
        {sheet === 'approval' ? (
          <Intro
            round="approval"
            stepIds={stepsFor('round', 'approval')}
            onStart={() => start(false, 'approval')}
            onClose={() => setSheet(null)}
            onNoPrintout={noPrintout('approval')}
          />
        ) : null}
        {sheet === 'noprintout' ? <NoPrintout kit={kit} onClose={() => setSheet(from)} /> : null}
        {finished ? (
          <Finish
            onDone={() => setFinished(false)}
            onOneMore={
              snap.run.round === 'approval'
                ? undefined
                : () => {
                    setFinished(false);
                    store.startRun({ round: 'scanner', run: 'one_more' });
                  }
            }
          />
        ) : null}
      </>
    ),
    /** The scanner menu's Practice entries: a replay of each round on a Test session with the kit. */
    menu:
      kit && snap.available
        ? {
            scanner: () => setSheet('intro'),
            ...(approval ? { approval: () => setSheet('approval') } : {}),
          }
        : null,
    startExtra: (
      <StartExtra
        snap={snap}
        ready={Boolean(kit)}
        onOffer={() => setSheet('intro')}
        onContinue={() => start(true, snap.continueAt?.round ?? 'scanner')}
        approval={approval && !practised ? { onOffer: () => setSheet('approval') } : undefined}
      />
    ),
    chip:
      view || paused ? <span className="scan-practice-pill">{COACH_EXTRA_COPY.chip}</span> : null,
  };
}
