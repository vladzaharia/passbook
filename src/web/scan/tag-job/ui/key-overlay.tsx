import { CircleAlert, Hand, Loader2, Nfc } from 'lucide-react';
import { type ReactNode, useEffect, useRef } from 'react';
import { ActionButton } from '../../ui/action-button.tsx';
import type { RunnerState } from '../runner-types.ts';
import {
  KEY_ACTION_LABEL,
  type KeyAction,
  type KeyTone,
  keyView,
  type ReadBackStep,
} from './key-view.ts';
import './key-overlay.css';

export interface KeyOverlayHandlers {
  tryAgain(): void;
  nextTag(): void;
  cancel(): void;
  dismiss(): void;
}

const ICON: Record<KeyTone, ReactNode> = {
  working: <Nfc aria-hidden size={22} />,
  lift: <Hand aria-hidden size={22} />,
  hold: <Loader2 aria-hidden size={22} className="scan-key-spin" />,
  lost: <Hand aria-hidden size={22} />,
  refused: <CircleAlert aria-hidden size={22} />,
  failed: <CircleAlert aria-hidden size={22} />,
  done: <Nfc aria-hidden size={22} />,
};

/** The key job's overlay over the live camera: one line, the count, and the few things to press. */
export function KeyOverlay({
  state,
  on,
  readBack,
  accept,
}: {
  state: RunnerState;
  on: KeyOverlayHandlers;
  /** Set once the script is done and the fresh read is next. */
  readBack?: ReadBackStep;
  accept?: (() => void) | null;
}) {
  const view = keyView(state, readBack);
  const actionsRef = useRef<HTMLDivElement>(null);
  const alert = view?.tone === 'failed' || view?.tone === 'refused' || view?.tone === 'lost';
  // An error hands the first action focus, so a keyboard or switch user lands on the way out.
  useEffect(() => {
    if (alert)
      // The ring is for the keyboard: a programmatic focus must not draw it after a tap.
      actionsRef.current?.querySelector('button')?.focus({ focusVisible: false } as FocusOptions);
  }, [alert]);
  if (!view) return null;
  const press: Record<KeyAction, () => void> = {
    tryAgain: on.tryAgain,
    nextTag: on.nextTag,
    cancel: on.cancel,
    done: on.dismiss,
  };
  return (
    <section
      className="scan-key-overlay"
      data-tone={view.tone}
      data-testid="scan-key-overlay"
      role={alert ? 'alert' : 'status'}
      aria-label={view.label}
    >
      <div className="scan-key-head">
        <span className="scan-key-icon">{ICON[view.tone]}</span>
        <div>
          <p className="scan-key-label">{view.label}</p>
          {view.meta ? <p className="scan-key-meta">{view.meta}</p> : null}
        </div>
      </div>
      {view.actions.length ? (
        <div className="scan-sheet-actions scan-dock-row" ref={actionsRef}>
          {accept && state.job?.compact && state.phase === 'waitingTag' ? (
            <ActionButton variant="filled" className="scan-key-renew" onClick={accept}>
              Write or renew
            </ActionButton>
          ) : null}
          {view.actions.map((a, i) => (
            <ActionButton
              key={a}
              variant={i === 0 && a !== 'cancel' ? 'filled' : 'gray'}
              aria-label={KEY_ACTION_LABEL[a]}
              onClick={press[a]}
            >
              {KEY_ACTION_LABEL[a]}
            </ActionButton>
          ))}
        </div>
      ) : null}
    </section>
  );
}
