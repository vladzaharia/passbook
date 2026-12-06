import { ArrowLeft } from 'lucide-react';
import { type ButtonHTMLAttributes, type ReactNode, useEffect, useId, useRef } from 'react';
import './staff-sheet.css';

/** Test ids the host may set on the sheet's own controls. */
export interface SheetIds {
  back: string;
  cancel: string;
  device: string;
  done: string;
}
export const SHEET_IDS: SheetIds = {
  back: 'ssheet-back',
  cancel: 'ssheet-cancel',
  device: 'ssheet-device',
  done: 'ssheet-done',
};

/**
 * The sheet's frame: a lower card in portrait, the right column in landscape; a back button and a title.
 * `hostClass` adds `<hostClass>` and `<hostClass>-body` to the frame and body so a host can add its own rules.
 */
export function SheetFrame({
  title,
  onBack,
  backLabel,
  testId,
  backTestId = SHEET_IDS.back,
  hostClass,
  aside,
  fixed,
  foot,
  footClass,
  focusKey,
  children,
}: {
  title: string;
  /** No back arrow when absent: the sheet's own Cancel is the way out. */
  onBack?: () => void;
  backLabel?: string;
  testId: string;
  backTestId?: string;
  hostClass?: string;
  aside?: ReactNode;
  /** Holds the frame's height from step to step. */
  fixed?: boolean;
  /** The primary action: a row of its own under the body, never over it. */
  foot?: ReactNode;
  footClass?: string;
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
      className={hostClass ? `ssheet ${hostClass}` : 'ssheet'}
      role="dialog"
      aria-labelledby={id}
      data-testid={testId}
      data-fixed={fixed ? '' : undefined}
    >
      <header className="ssheet-head">
        {onBack ? (
          <button
            type="button"
            className="ssheet-back"
            aria-label={backLabel}
            data-testid={backTestId}
            onClick={onBack}
          >
            <ArrowLeft aria-hidden />
          </button>
        ) : null}
        <h2 id={id} ref={title$} tabIndex={-1}>
          {title}
        </h2>
        {aside}
      </header>
      <div className={hostClass ? `ssheet-body ${hostClass}-body` : 'ssheet-body'}>{children}</div>
      {foot ? (
        <div className={footClass ? `ssheet-foot ${footClass}` : 'ssheet-foot'} data-solo="">
          {foot}
        </div>
      ) : null}
    </section>
  );
}

/** A full-width sheet button. */
export function SheetButton({
  children,
  onClick,
  tone = 'primary',
  testId,
  disabled,
  full = true,
  className,
  ...rest
}: {
  children: ReactNode;
  onClick: () => void;
  tone?: 'primary' | 'quiet';
  testId?: string;
  disabled?: boolean;
  /** Fills the row. */
  full?: boolean;
  /** A host's own class for extras, such as a hold ring. */
  className?: string;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onClick' | 'className' | 'children' | 'type'>) {
  return (
    <button
      type="button"
      {...rest}
      className={className ? `ssheet-btn ${className}` : 'ssheet-btn'}
      data-tone={tone}
      data-full={full ? '' : undefined}
      data-testid={testId}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

/** What a failed try says: one line, no detail. */
export function SheetNote({ children }: { children: ReactNode }) {
  return (
    <p className="ssheet-note" role="alert">
      {children}
    </p>
  );
}
