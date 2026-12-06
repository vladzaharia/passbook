import { X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { FormKind } from '../../../pass-forms/index.ts';
import { AcceptedPanel } from '../../accepted/accepted-panel.tsx';
import { ACCEPTED_COPY } from '../../accepted/copy.ts';
import type { CurrentTemplate } from '../../accepted/model.ts';
import type { AcceptedState } from '../../accepted/use-accepted-passes.ts';

const SCALE = { wallet: 0.62, email: 0.62, page: 0.62, card: 1, paper: 0.3 };

/**
 * The Desk's shell around the shared panel body. Not modal: the console behind stays live, and Esc
 * closes it (the hook owns the key).
 */
export function AcceptedDeskPanel({
  state,
  onRetry,
  current,
  onForm,
  onClose,
  focusIn,
}: {
  state: AcceptedState;
  onRetry: () => void;
  current: CurrentTemplate | null;
  onForm: (kind: FormKind) => void;
  onClose: () => void;
  /** True after a keyboard open: focus moves into the panel. A pointer open leaves focus where it is. */
  focusIn: boolean;
}) {
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    if (focusIn) root.current?.focus({ preventScroll: true });
  }, [focusIn]);
  return (
    <section
      ref={root}
      tabIndex={-1}
      role="dialog"
      aria-modal="false"
      aria-label={ACCEPTED_COPY.title}
      className="op-accepted"
      data-testid="op-accepted-panel"
    >
      <header className="op-accepted-head">
        <h2 className="op-accepted-title">{ACCEPTED_COPY.title}</h2>
        <button
          type="button"
          className="op-accepted-x"
          aria-label={ACCEPTED_COPY.close}
          data-testid="op-accepted-close"
          onClick={onClose}
        >
          <X aria-hidden="true" />
        </button>
      </header>
      <AcceptedPanel
        state={state}
        onRetry={onRetry}
        current={current}
        onForm={onForm}
        scale={SCALE}
      />
    </section>
  );
}
