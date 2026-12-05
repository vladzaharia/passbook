import { ArrowLeft } from 'lucide-react';
import { type ReactNode, useId } from 'react';
import './staff-sheet.css';

/** The sheet's frame: a lower card in portrait, the right column in landscape; a back button and a title. */
export function SheetFrame({
  title,
  onBack,
  backLabel,
  testId,
  children,
}: {
  title: string;
  onBack: () => void;
  backLabel: string;
  testId: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className="ssheet" role="dialog" aria-labelledby={id} data-testid={testId}>
      <header className="ssheet-head">
        <button
          type="button"
          className="ssheet-back"
          aria-label={backLabel}
          data-testid="kiosk-panel-back"
          onClick={onBack}
        >
          <ArrowLeft aria-hidden />
        </button>
        <h2 id={id}>{title}</h2>
      </header>
      <div className="ssheet-body">{children}</div>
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
}: {
  children: ReactNode;
  onClick: () => void;
  tone?: 'primary' | 'quiet';
  testId?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className="ssheet-btn"
      data-tone={tone}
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
