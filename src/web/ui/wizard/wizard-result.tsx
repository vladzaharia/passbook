import { type ReactNode, useRef } from 'react';
import { DialogContent } from '../dialog.tsx';
import { type DoneNext, type DoneSecondary, DoneView } from '../done-view.tsx';

/** What a finish hands over: the dialog shows the title and icon in its header and the body under it. */
export interface ResultSpec {
  /** The outcome: "Copy your key". */
  title: string;
  /** The entity's glyph doing its verb; it plays its done motion once. */
  icon?: ReactNode;
  /** A reveal (secret, link, QR, pairing) or a report, shown under the DoneView's buddy. */
  body?: ReactNode;
  /** DoneView's consequence line. */
  line?: ReactNode;
  /** "What happens next", two or three items. */
  next?: readonly DoneNext[];
  /** An outline button before Done ("Invite another"). */
  secondary?: DoneSecondary;
  /**
   * `reveal` (secret, signing key, pairing code, QR): the value with no buddy, and Done reads
   * "I saved it". `notice` (not included, nothing made): the buddy with no check. Else `done`.
   */
  kind?: 'done' | 'reveal' | 'notice';
  /** The Done button's label: "I saved it" for a reveal, else "Done". */
  doneLabel?: string;
  /** A Done button under the body. Leave it out when the body has its own gate (SecretReveal). */
  onDone?: () => void;
}

/** The ResultSpec's part of a DoneView's props. */
export function doneProps(r: ResultSpec) {
  const reveal = r.kind === 'reveal';
  return {
    title: r.title,
    line: r.line,
    next: r.next,
    secondary: r.secondary,
    doneLabel: r.doneLabel ?? (reveal ? 'I saved it' : 'Done'),
    onDone: r.onDone,
    buddy: !reveal,
    check: r.kind !== 'notice',
  };
}

/** The icon and title as the dialog's heading. */
export function WizardResultTitle({ title, icon }: Pick<ResultSpec, 'title' | 'icon'>) {
  return (
    <span className="inline-flex items-center gap-2">
      {icon ? (
        <span data-verb-done="" className="inline-flex text-accent-fg [&>svg]:size-4">
          {icon}
        </span>
      ) : null}
      {title}
    </span>
  );
}

/**
 * The dialog panel both shells show in place of their form once a result arrives: md, the
 * result's own title with focus on it, a happy buddy seated on its top edge, no X, and Esc and outside clicks ignored. Render it inside
 * a `Dialog` whose onOpenChange does nothing.
 */
export function ResultDialogContent({
  result,
  onCloseAutoFocus,
}: {
  result: ResultSpec;
  onCloseAutoFocus?: () => void;
}) {
  const title = useRef<HTMLSpanElement>(null);
  return (
    <DialogContent
      size="md"
      closeButton={false}
      onCloseAutoFocus={onCloseAutoFocus}
      onOpenAutoFocus={(e) => {
        e.preventDefault();
        title.current?.focus({ preventScroll: true });
      }}
      title={
        <span ref={title} tabIndex={-1} className="outline-none">
          <WizardResultTitle title={result.title} icon={result.icon} />
        </span>
      }
      onInteractOutside={(e) => e.preventDefault()}
      onEscapeKeyDown={(e) => e.preventDefault()}
    >
      <DoneView {...doneProps(result)} showTitle={false}>
        {result.body}
      </DoneView>
    </DialogContent>
  );
}
