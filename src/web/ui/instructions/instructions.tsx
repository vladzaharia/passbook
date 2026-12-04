import { ChevronDown } from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { cn } from '../../lib/cn.ts';
import { PHONE, useMediaQuery } from '../../lib/media.ts';
import { CheckboxField } from '../checkbox.tsx';
import { StepMarker, type StepMarkerState } from '../step-marker.tsx';
import type { SetupTopic, SetupValues } from '../webhook-setup/types.ts';
import { CheckRow, type InstructionCheck } from './check-row.tsx';
import { type InstructionPart, InstructionParts } from './instruction-part.tsx';

export interface InstructionStep {
  id: string;
  /** An imperative of eight words or fewer. */
  title: string;
  /** The chip: "In Apple Developer", "On the device". */
  where?: string | undefined;
  parts: readonly InstructionPart[];
  /** With a check the step ticks itself when it passes, and has no Done box. */
  check?: InstructionCheck | undefined;
  /** False: the labels were not confirmed against the other system's screen. */
  verified?: boolean | undefined;
}

export interface InstructionsProps {
  /** Names the list. */
  label: string;
  steps: readonly InstructionStep[];
  /** What a guide's `copy` fields resolve to. */
  values?: SetupValues | undefined;
  topics?: readonly SetupTopic[] | undefined;
  /** Done ticks persist here, per object (a convenience: nothing depends on them). */
  storageKey?: string | undefined;
  /** The org's zone, for check times. */
  zone?: string | undefined;
  className?: string | undefined;
}

function readDone(key: string | undefined): string[] {
  if (!key) return [];
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? '[]') as unknown;
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function useDone(key: string | undefined) {
  const [done, setDone] = useState<string[]>(() => readDone(key));
  useEffect(() => setDone(readDone(key)), [key]);
  function set(next: string[]) {
    setDone(next);
    if (!key) return;
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // Storage is a convenience; the ticks stay for this view.
    }
  }
  return [done, set] as const;
}

/** Ids whose check passed after the list mounted: their marker pops and the tick draws. */
function useFresh(steps: readonly InstructionStep[]): ReadonlySet<string> {
  const seen = useRef(new Map<string, boolean>());
  const fresh = useRef(new Set<string>());
  for (const s of steps) {
    const ok = s.check?.state === 'ok';
    if (seen.current.get(s.id) === false && ok) fresh.current.add(s.id);
    seen.current.set(s.id, ok);
  }
  return fresh.current;
}

function markerState(s: InstructionStep, finished: boolean): StepMarkerState {
  if (finished) return 'done';
  return s.check?.state === 'failed' ? 'failed' : 'todo';
}

/**
 * Work done outside the form as numbered steps: where to do it, the value or command with Copy, and
 * a visible check. Every step is open, except on a phone: there they are an accordion, one open at
 * a time, and ticking a step opens the next with focus on its header.
 */
export function Instructions({
  label,
  steps,
  values,
  topics,
  storageKey,
  zone,
  className,
}: InstructionsProps) {
  const narrow = useMediaQuery(PHONE);
  const base = useId();
  const list = useRef<HTMLOListElement>(null);
  const [done, setDone] = useDone(storageKey);
  const fresh = useFresh(steps);
  const isDone = (s: InstructionStep) => (s.check ? s.check.state === 'ok' : done.includes(s.id));
  const next = steps.findIndex((s) => !isDone(s));
  // Every step done: the last stays open.
  const firstOpen = next === -1 ? steps.length - 1 : next;
  const [open, setOpen] = useState<number | null>(null);
  const at = open ?? firstOpen;

  // A tick or a passing check folds the focused section away: focus follows to the open header.
  const shownAt = useRef(at);
  useEffect(() => {
    if (shownAt.current === at) return;
    shownAt.current = at;
    if (!narrow || at < 0) return;
    const active = document.activeElement;
    const lost =
      active === document.body ||
      (active instanceof HTMLElement &&
        list.current?.contains(active) &&
        active.closest('section[hidden]') !== null);
    if (lost) document.getElementById(`${base}-h${at}`)?.focus();
  }, [narrow, at, base]);

  function tick(i: number, id: string) {
    const on = !done.includes(id);
    setDone(on ? [...done, id] : done.filter((x) => x !== id));
    if (on && narrow) setOpen(Math.min(i + 1, steps.length - 1));
  }

  return (
    <div className={cn('@container min-w-0', className)}>
      <ol ref={list} aria-label={label} className="flex flex-col gap-5">
        {steps.map((s, i) => {
          const finished = isDone(s);
          const shown = !narrow || at === i;
          const head = `${base}-h${i}`;
          const body = `${base}-b${i}`;
          const where: ReactNode = s.where ? (
            <span className="inline-flex min-h-5 shrink-0 items-center rounded-full border border-border bg-surface-sunken px-2 text-xs font-medium text-fg-muted">
              {s.where}
            </span>
          ) : null;
          const title = (
            <>
              <StepMarker
                state={markerState(s, finished)}
                n={i + 1}
                fresh={fresh.has(s.id) || undefined}
              />
              <span className="min-w-0 text-left text-sm font-semibold text-fg-strong">
                {s.title}
                {finished ? <span className="sr-only"> (done)</span> : null}
              </span>
            </>
          );
          return (
            <li key={s.id} data-open={shown || undefined} className="min-w-0">
              {narrow ? (
                <button
                  type="button"
                  id={head}
                  aria-expanded={shown}
                  aria-controls={body}
                  onClick={() => setOpen(shown ? -1 : i)}
                  className="flex min-h-11 w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-md focus-visible:outline-2 focus-visible:outline-focus"
                >
                  {title}
                  {where}
                  <ChevronDown
                    aria-hidden
                    className={cn(
                      'ml-auto size-4 shrink-0 text-fg-muted transition-transform duration-(--wl-dur-hover) motion-reduce:transition-none',
                      shown && 'rotate-180',
                    )}
                  />
                </button>
              ) : (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <h4 id={head} className="contents">
                    {title}
                  </h4>
                  {where}
                </div>
              )}
              <section
                id={body}
                aria-labelledby={head}
                hidden={!shown}
                className="mt-3 flex min-w-0 flex-col gap-3 pl-0 @lg:pl-9"
              >
                {s.verified === false ? (
                  <span className="text-xs text-fg-muted">Labels may differ</span>
                ) : null}
                <InstructionParts parts={s.parts} values={values} topics={topics} />
                {s.check ? (
                  <CheckRow {...s.check} zone={zone} />
                ) : (
                  <CheckboxField
                    label="Done"
                    checked={finished}
                    onCheckedChange={() => tick(i, s.id)}
                    className="w-fit"
                  />
                )}
              </section>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
