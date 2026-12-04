import { useEffect, useMemo, useState } from 'react';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { PRESET_COPY } from '../../../shared/copy/scan-practice.ts';
import { getMode } from '../../lib/mode.ts';
import type { ScanApi } from '../api/scan-api.ts';
import type { ScanState } from '../machine/types.ts';
import { createMemoryKeyValue } from '../offline/wipe.ts';
import { practiceCalls } from '../practice/api.ts';
import { stepsFor } from '../practice/steps.ts';
import { createProgressSync, type QueuedUpdate } from '../practice/sync.ts';
import { createSeenNotes, type SeenNote } from '../practice/triggers.ts';
import { usePractice } from '../practice/use-practice.ts';
import { usePracticeBridge } from './bridge.ts';
import { Coach } from './coach.tsx';
import type { CoachMenuAction } from './coach-menu.tsx';
import { ringAction } from './coach-ring.tsx';
import { COACH_EXTRA_COPY } from './copy.ts';
import { Finish } from './finish.tsx';
import { FirstRealNote } from './first-real-note.tsx';
import { Intro } from './intro.tsx';
import { kitHas, type PracticeKit } from './kit.ts';
import { NoPrintout } from './no-printout.tsx';
import { StartExtra } from './start-extra.tsx';
import { coachView } from './view.ts';

type Sheet = 'intro' | 'noprintout' | null;
const UNDO_MINUTES = 5;
// The org's training preset is not on the scan session yet; the first preset's scenario stands in.
const PRESET = 'gym';
// SK2 serves the kit's codes and page numbers; until then no code is in the kit and none is shown.
const useKit = (): PracticeKit | null => null;

/** Mounts the practice layer on the real scanner: coach, offer, finish, Start row, chip and note. */
export function usePracticeLayer({
  api,
  session,
  s,
  now,
}: {
  api: ScanApi;
  session: ScanSession;
  s: ScanState;
  now: () => number;
}) {
  const mode = session.scanner?.mode ?? getMode();
  const kit = useKit();
  const staffId = session.staff?.id ?? 'device';
  const deps = useMemo(() => {
    const calls = practiceCalls(api.request);
    const sync = createProgressSync({ api: calls, kv: createMemoryKeyValue<QueuedUpdate>(), now });
    const seen = createSeenNotes(createMemoryKeyValue<SeenNote>(), staffId);
    return { calls, sync, seen };
  }, [api, now, staffId]);
  const { snapshot: snap, store } = usePractice({
    sync: deps.sync,
    now,
    mode: mode === 'test' ? 'test' : 'live',
    inKit: (code) => kitHas(kit, code),
    seen: deps.seen,
  });
  const [sheet, setSheet] = useState<Sheet>(null);
  const [finished, setFinished] = useState(false);
  usePracticeBridge(store, s, now);
  useEffect(() => {
    void store.loadSeen();
    deps.calls.getProgress('scanner').then(
      (rows) => store.hydrate(rows, 'scanner'),
      () => undefined,
    );
  }, [store, deps]);
  useEffect(() => store.setMode(mode === 'test' ? 'test' : 'live'), [store, mode]);
  const status = snap.run.status;
  useEffect(() => {
    if (status === 'finished') setFinished(true);
  }, [status]);
  const view = coachView(snap, PRESET_COPY[PRESET].scanner, UNDO_MINUTES);
  const beat = snap.beats.find((b) => !b.done)?.action ?? null;
  useEffect(() => (view ? ringAction(beat) : undefined), [view, beat]);
  const busy = s.loop.s === 'verdict' || s.loop.s === 'checking' || Boolean(s.overlay || s.block);
  const menu = (a: CoachMenuAction) => {
    const t = now();
    if (a === 'skip') store.dispatch({ type: 'skip', now: t });
    else if (a === 'pause') store.dispatch({ type: 'pause' });
    else store.dispatch({ type: 'end' });
  };
  const start = (resume: boolean) => {
    setSheet(null);
    store.startRun({ round: 'scanner', run: 'round', resume });
  };
  const paused = status === 'paused';
  return {
    coach: view ? (
      <Coach
        view={view}
        kit={kit}
        compact={busy}
        onNext={() => store.dispatch({ type: 'exit', exit: 'next', now: now() })}
        onMenu={menu}
      />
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
            onNoPrintout={() => setSheet('noprintout')}
          />
        ) : null}
        {sheet === 'noprintout' ? <NoPrintout kit={kit} onClose={() => setSheet('intro')} /> : null}
        {finished ? <Finish onDone={() => setFinished(false)} /> : null}
      </>
    ),
    startExtra: (
      <StartExtra snap={snap} onOffer={() => setSheet('intro')} onContinue={() => start(true)} />
    ),
    chip:
      view || paused ? <span className="scan-practice-pill">{COACH_EXTRA_COPY.chip}</span> : null,
  };
}
