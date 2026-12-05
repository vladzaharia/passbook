import {
  ChevronLeft,
  ChevronRight,
  FileText,
  Globe,
  IdCard,
  Mail,
  WalletCards,
  X,
} from 'lucide-react';
import { lazy, Suspense, useEffect, useRef } from 'react';
import type { FormKind } from '../../../pass-forms/index.ts';
import { SegmentedControl, type SegmentOption } from '../../../ui/segmented-control.tsx';
import { ACCEPTED_COPY } from './accepted-copy.ts';
import type { AcceptedPass } from './accepted-model.ts';

const PassForms = lazy(() =>
  import('../../../pass-forms/index.ts').then((m) => ({ default: m.PassForms })),
);

const ICON = { wallet: WalletCards, email: Mail, page: Globe, card: IdCard, paper: FileText };
const SCALE = { wallet: 0.62, email: 0.62, page: 0.62, card: 1, paper: 0.3 };

/**
 * One accepted pass in the form the staff member picks. Not modal: the console behind stays live, and
 * Esc closes it (the hook owns the key).
 */
export function AcceptedPanel({
  pass,
  position,
  total,
  isThis,
  kind,
  onKind,
  onStep,
  onClose,
  focusIn,
}: {
  pass: AcceptedPass;
  position: number;
  total: number;
  isThis: boolean;
  kind: FormKind;
  onKind: (k: FormKind) => void;
  onStep: (by: 1 | -1) => void;
  onClose: () => void;
  /** True after a keyboard open: focus moves into the panel. A pointer open leaves focus where it is. */
  focusIn: boolean;
}) {
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    if (focusIn) root.current?.focus({ preventScroll: true });
  }, [focusIn]);
  const options: SegmentOption<FormKind>[] = pass.forms.map((k) => ({
    value: k,
    label: ACCEPTED_COPY.formLabel[k],
    icon: ICON[k],
    title: ACCEPTED_COPY.formTitle[k],
  }));
  return (
    <section
      ref={root}
      tabIndex={-1}
      role="dialog"
      aria-modal="false"
      aria-label={`${ACCEPTED_COPY.stack}: ${pass.name}`}
      className="op-accepted"
      data-testid="op-accepted-panel"
    >
      <header className="op-accepted-head">
        <div className="op-accepted-title">
          <h2>{pass.name}</h2>
          {isThis ? <span className="op-accepted-chip">{ACCEPTED_COPY.thisPass}</span> : null}
        </div>
        {total > 1 ? (
          <div className="op-accepted-nav">
            <button
              type="button"
              aria-label={ACCEPTED_COPY.previous}
              data-testid="op-accepted-prev"
              onClick={() => onStep(-1)}
            >
              <ChevronLeft aria-hidden="true" />
            </button>
            <span aria-live="polite">{ACCEPTED_COPY.position(position, total)}</span>
            <button
              type="button"
              aria-label={ACCEPTED_COPY.next}
              data-testid="op-accepted-next"
              onClick={() => onStep(1)}
            >
              <ChevronRight aria-hidden="true" />
            </button>
          </div>
        ) : null}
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
      <SegmentedControl
        label={ACCEPTED_COPY.forms}
        options={options}
        value={kind}
        onValueChange={onKind}
        block
        className="op-accepted-forms"
      />
      <div className="op-accepted-body">
        <Suspense fallback={<div className="op-accepted-wait" aria-hidden="true" />}>
          <PassForms data={pass.data} forms={[kind]} scale={SCALE} />
        </Suspense>
      </div>
    </section>
  );
}
