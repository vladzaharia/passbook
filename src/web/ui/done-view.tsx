import { Check } from 'lucide-react';
import { lazy, type ReactNode, Suspense } from 'react';
import { Buddy } from './art/buddy.tsx';
import { Button } from './button.tsx';

// Lazy for the scan bundle, which must not carry the spark motion; the admin bundle already has it.
const Sparks = lazy(() => import('./sparks.tsx').then((m) => ({ default: m.Sparks })));

export interface DoneNext {
  title: string;
  line?: string;
}
export interface DoneSecondary {
  label: string;
  onSelect: () => void;
}

/**
 * The end of a flow: a buddy hops with a spark burst, `{Thing} {past verb}`, a line only for a
 * consequence, `children` (a report, a link), and Done. `ring` is a timed-return countdown beside
 * Done. A dialog that already shows the title in its header passes `showTitle={false}`. A run that
 * failed or was undone passes `mood`, `scene` and `sparks={false}`.
 */
export function DoneView({
  title,
  line,
  children,
  next,
  secondary,
  doneLabel = 'Done',
  onDone,
  ring,
  showTitle = true,
  titleIcon,
  mood = 'happy',
  scene = 'cheer',
  sparks = true,
  buddy = true,
  check = true,
}: {
  title: string;
  line?: ReactNode;
  children?: ReactNode;
  /** "What happens next": two or three steps. */
  next?: readonly DoneNext[];
  /** An outline button before Done ("Invite another"). */
  secondary?: DoneSecondary;
  /** Done by default. */
  doneLabel?: string;
  onDone?: () => void;
  ring?: ReactNode;
  showTitle?: boolean;
  /** A mark before the title (the run's check). */
  titleIcon?: ReactNode;
  mood?: 'happy' | 'sad';
  scene?: 'cheer' | 'sorry' | 'peek';
  sparks?: boolean;
  /** False when another buddy is on screen (an undo's progress bar carries one). */
  buddy?: boolean;
  /** False when the children are a reveal (SecretReveal) with its own gate: the buddy alone celebrates. */
  check?: boolean;
}) {
  // Titles can repeat: the nth repeat gets its own key.
  const seen = new Map<string, number>();
  const nextKeys = (next ?? []).map((item) => {
    const n = (seen.get(item.title) ?? 0) + 1;
    seen.set(item.title, n);
    return `${item.title}#${n}`;
  });
  return (
    <div
      className={`flex flex-col items-center gap-3 text-center ${buddy ? 'pt-12' : ''}`}
      data-done-view
    >
      {buddy ? (
        <div className="relative h-0 w-full">
          <Buddy mood={mood} scene={scene} size="sm" />
          {mood === 'happy' && check ? (
            <span
              aria-hidden="true"
              data-done-check=""
              className="wl-done-check absolute bottom-1 left-1/2 ml-9 inline-flex size-14 items-center justify-center rounded-full bg-accent text-accent-on"
            >
              <Check className="size-8" strokeWidth={3} />
            </span>
          ) : null}
          {sparks ? (
            <Suspense fallback={null}>
              <Sparks when size="lg" at="buddy" delay={440} />
            </Suspense>
          ) : null}
        </div>
      ) : null}
      {showTitle ? (
        <h2 className="flex items-center gap-2 text-lg font-semibold text-fg">
          {titleIcon}
          {title}
        </h2>
      ) : null}
      {line ? <p className="text-sm text-fg-muted">{line}</p> : null}
      {children ? <div className="w-full text-left">{children}</div> : null}
      {next?.length ? (
        <ol
          aria-label="What happens next"
          className="w-full divide-y divide-border rounded-lg border border-border bg-surface-raised text-left"
        >
          {next.map((item, i) => (
            <li key={nextKeys[i]} className="flex items-start gap-3 p-3">
              <span
                aria-hidden="true"
                className="mt-px inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-semibold text-accent-on"
              >
                {i + 1}
              </span>
              <span className="min-w-0">
                <b className="block font-medium text-fg-strong">{item.title}</b>
                {item.line ? (
                  <span className="block text-xs text-fg-muted">{item.line}</span>
                ) : null}
              </span>
            </li>
          ))}
        </ol>
      ) : null}
      {onDone || ring || secondary ? (
        <div className="mt-2 flex items-center gap-3 max-sm:w-full max-sm:[&>button]:flex-1">
          {ring}
          {secondary ? (
            <Button variant="outline" onClick={secondary.onSelect}>
              {secondary.label}
            </Button>
          ) : null}
          {onDone ? <Button onClick={onDone}>{doneLabel}</Button> : null}
        </div>
      ) : null}
    </div>
  );
}
