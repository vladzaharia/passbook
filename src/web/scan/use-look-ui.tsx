import { type ReactNode, useState } from 'react';
import type { ScanSession } from '../../shared/contracts/scan-session.ts';
import type { ScanApi } from './api/scan-api.ts';
import type { MachineEvent } from './machine/access-events.ts';
import type { LookView } from './machine/identify-state.ts';
import type { ScanOutcome, ScanState } from './machine/types.ts';
import type { ScanRuntime } from './platform/runtime.ts';
import { LookActions } from './result/look-actions.tsx';
import { IdentityCard } from './result/look-card.tsx';
import { LOOK_COPY } from './result/look-copy.ts';
import { FailedCard, NotFoundCard, OfflineCard } from './result/look-states.tsx';
import { QuickNote } from './result/quick-note.tsx';
import { type NoteTarget, useQuickNote } from './result/use-quick-note.ts';
import { CheckingSlot } from './ui/checking/checking-slot.tsx';
import { IdentifyStage, ModeFlash } from './ui/look-stage.tsx';
import { canLook, inLook, lookOf } from './ui/look-view.ts';
import type { ScanMode } from './ui/mode-toggle.tsx';

interface Props {
  s: ScanState;
  dispatch: (event: MachineEvent) => void;
  runtime: ScanRuntime;
  api: ScanApi;
  session: ScanSession;
  /** The verdict on screen, if any: its pass takes a note. */
  result: ScanOutcome | null;
  /** Opens the roster search. */
  search: () => void;
}

/** Who a note on this view is about, and where it goes. Null when nothing can take one. */
function noteOf(view: LookView | null): { target: NoteTarget; who: string; owner: string } | null {
  if (view?.s === 'record' && view.result.record) {
    const { holder, passes } = view.result.record;
    const first = passes[0];
    return first ? { target: { passId: first.passId }, who: holder.title, owner: view.key } : null;
  }
  if (view?.s === 'offline' && view.input.code)
    return {
      target: { code: view.input.code, method: view.input.method },
      who: LOOK_COPY.unknownPass,
      owner: view.input.id,
    };
  return null;
}

/**
 * Look up for the handheld loop: the toggle, the stage and flash over the camera, the card and its
 * actions, and the quick note. It reads the machine's answers and sends its events; nothing here
 * decides who may look up.
 */
export function useLookUi({ s, dispatch, runtime, api, session, result, search }: Props) {
  const st = lookOf(s);
  const look = inLook(s);
  const can = canLook(s);
  const quick = useQuickNote(api, runtime, s.online);
  const [noting, setNoting] = useState<{
    target: NoteTarget;
    who: string;
    owner: string;
  } | null>(null);
  const role = session.staff?.role;
  const mayNote = can || role === 'desk' || role === 'manager';
  const view = look ? st.view : null;
  const close = () => dispatch({ type: 'identify.close' });
  const note = mayNote ? noteOf(view) : null;
  const ready = s.loop.s === 'ready';
  const startNote = (n: NonNullable<typeof note>) => () => setNoting(n);

  let card: ReactNode = null;
  let actions: ReactNode = null;
  if (view?.s === 'checking') card = <CheckingSlot since={view.since} input={view.input} />;
  else if (view?.s === 'record') {
    const r = view.result;
    const passes = r.record?.passes ?? [];
    const only = passes.length === 1 ? passes[0] : undefined;
    const may = Boolean(only?.actions[0]?.allowed) && ready;
    if (r.outcome === 'identified' && r.record) {
      const local = quick.local.owner === view.key ? quick.local.notes : [];
      card = (
        <IdentityCard
          result={r}
          local={local}
          onCheckIn={ready ? (passId) => dispatch({ type: 'identify.checkin', passId }) : undefined}
        />
      );
      actions = (
        <LookActions
          checkIn={
            may && only
              ? () => dispatch({ type: 'identify.checkin', passId: only.passId })
              : undefined
          }
          again={Boolean(only?.inNow)}
          rowCheckIn={ready && passes.some((p) => p.actions[0]?.allowed) && passes.length > 1}
          onNote={note ? startNote(note) : undefined}
          onDone={close}
        />
      );
    } else {
      card = <NotFoundCard result={r} input={view.input} />;
      actions = <LookActions onSearch={search} onDone={close} />;
    }
  } else if (view?.s === 'offline') {
    card = <OfflineCard look={view.look} at={view.since} />;
    actions = <LookActions onNote={note ? startNote(note) : undefined} onDone={close} />;
  } else if (view?.s === 'failed') {
    card = <FailedCard at={view.since} />;
    actions = (
      <LookActions onRetry={() => dispatch({ type: 'read', input: view.input })} onDone={close} />
    );
  }
  // A verdict (Check in now answers with one) owns the card and the dock.
  const own = !result && card !== null;

  const verdictPass = result?.card?.passId;
  const verdictNote =
    mayNote && verdictPass
      ? startNote({
          target: { passId: verdictPass },
          who: result?.card?.title ?? '',
          owner: result?.requestId ?? verdictPass,
        })
      : undefined;

  const layer = noting ? (
    <QuickNote
      who={noting.who}
      suggestions={session.noteSuggestions ?? []}
      onSave={(body) => quick.save(noting.target, noting.owner, body)}
      onClose={() => setNoting(null)}
    />
  ) : null;

  const stage = (
    <>
      {look ? <IdentifyStage /> : null}
      <ModeFlash mode={st.mode} dropped={st.dropped} />
    </>
  );

  return {
    look,
    stage,
    layer,
    card: own ? card : null,
    actions: own ? actions : null,
    onVerdictNote: verdictNote,
    modeToggle: {
      mode: (look ? 'look-up' : 'check-in') as ScanMode,
      canIdentify: can,
      onMode: (mode: ScanMode) =>
        dispatch({ type: 'identify.mode', mode: mode === 'look-up' ? 'identify' : 'check_in' }),
    },
  };
}
