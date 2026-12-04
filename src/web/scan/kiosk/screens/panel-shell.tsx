import { ArrowLeft } from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef } from 'react';
import { KIOSK_COPY } from '../../../../shared/copy/scan-kiosk.ts';
import './kiosk-panel.css';

/** The guest panel's frame: a raised sheet over the attract screen, a back button, a title and an aside. */
export function PanelShell({
  title,
  onBack,
  aside,
  testId,
  fixed,
  foot,
  focusKey,
  children,
}: {
  title: string;
  onBack: () => void;
  aside?: ReactNode;
  testId: string;
  /** Holds the panel's height from step to step: a flow whose steps differ in length. */
  fixed?: boolean;
  /** The primary action: a row of its own under the scrolling body, never over it. */
  foot?: ReactNode;
  /** Moves focus to the title when this changes, so a screen reader hears each new step. */
  focusKey?: string | number;
  children: ReactNode;
}) {
  const id = useId();
  const title$ = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focusKey !== undefined) title$.current?.focus({ preventScroll: true });
  }, [focusKey]);
  return (
    <section
      className="kpanel"
      role="dialog"
      aria-labelledby={id}
      data-testid={testId}
      data-fixed={fixed ? '' : undefined}
    >
      <header className="kpanel-head">
        <button
          type="button"
          className="kpanel-back"
          aria-label={KIOSK_COPY.walkIn.back}
          data-testid="kiosk-panel-back"
          onClick={onBack}
        >
          <ArrowLeft aria-hidden />
        </button>
        <h2 id={id} ref={title$} tabIndex={-1}>
          {title}
        </h2>
        {aside}
      </header>
      <div className="kpanel-body">{children}</div>
      {foot ? (
        <div className="kpanel-foot kpanel-foot-row" data-solo="">
          {foot}
        </div>
      ) : null}
    </section>
  );
}

/** What a failed try says: one line, no detail. */
export function PanelNote({ children }: { children: ReactNode }) {
  return (
    <p className="kpanel-note" role="alert">
      {children}
    </p>
  );
}

/** Inputs the guest types into: no autofill, no suggestions, nothing kept. */
export const PRIVATE_INPUT = {
  autoComplete: 'off',
  autoCorrect: 'off',
  autoCapitalize: 'off',
  spellCheck: false,
} as const;
