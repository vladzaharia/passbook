import { useEffect, useRef } from 'react';
import { COACH_COPY } from '../../../shared/copy/scan-practice.ts';
import { fill } from '../ui/copy.ts';
import { CoachMenu, type CoachMenuAction } from './coach-menu.tsx';
import { COACH_EXTRA_COPY } from './copy.ts';
import { DESK_LEAVE } from './desk-copy.ts';
import { GuideRef } from './guide-ref.tsx';
import type { PracticeKit } from './kit.ts';
import { Pictogram } from './pictogram.tsx';
import type { CoachView } from './view.ts';
import './practice.css';

export interface CoachProps {
  view: CoachView;
  kit: PracticeKit | null;
  /** A verdict, PIN pad or note is up: the coach shrinks to one line. */
  compact: boolean;
  onNext: () => void;
  onMenu: (a: CoachMenuAction) => void;
  /** The Desk's Your call: leave the row alone. */
  onLeave?: () => void;
}

/** The coach (§3.2): one card above the dock, on the real scanner. Beats tick on the real check. */
export function Coach({ view, kit, compact, onNext, onMenu, onLeave }: CoachProps) {
  const live = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (live.current)
      live.current.textContent = [view.counter, view.title, view.instruction, view.scenario]
        .filter(Boolean)
        .join('. ');
  }, [view.counter, view.title, view.instruction, view.scenario]);
  const pass = view.passes[0];
  return (
    <section
      className="scan-coach"
      aria-label={COACH_EXTRA_COPY.coach}
      data-compact={compact}
      data-step={view.stepId}
      data-testid="coach"
    >
      <div className="scan-coach-head">
        <span className="scan-coach-count">{view.counter}</span>
        <span className="scan-coach-title">{view.title}</span>
        <span className="scan-coach-pips">
          {view.beats.map((b, i) => (
            <span
              // biome-ignore lint/suspicious/noArrayIndexKey: beats are a fixed ordered list
              key={i}
              className="scan-coach-pip"
              data-done={b.done}
              role="img"
              aria-label={`${fill(COACH_EXTRA_COPY.beat, { n: String(i + 1), total: String(view.beats.length) })}${b.done ? ' ✓' : ''}`}
            />
          ))}
        </span>
        <CoachMenu onPick={onMenu} />
      </div>
      {view.happened && !compact ? (
        <p className="scan-coach-happened" data-testid="coach-happened">
          {view.happened.shape ? <Pictogram name={view.happened.shape} size={16} /> : null}
          {view.happened.lines.map((l) => (
            <span key={l}>{l}</span>
          ))}
        </p>
      ) : null}
      <p className="scan-coach-line">
        <Pictogram name={view.icon} size={22} outline />
        <span data-testid="coach-instruction">{view.instruction}</span>
      </p>
      {view.scenario ? (
        <p className="scan-coach-scenario" data-testid="coach-scenario">
          {view.scenario}
        </p>
      ) : null}
      {pass ? <GuideRef id={pass.id} name={pass.name} kit={kit} busy={compact} /> : null}
      {view.next ? (
        <button type="button" className="scan-coach-btn" onClick={onNext} data-testid="coach-next">
          {COACH_COPY.next}
        </button>
      ) : null}
      {onLeave && view.call ? (
        <button
          type="button"
          className="scan-coach-btn"
          onClick={onLeave}
          data-testid="coach-leave"
        >
          {DESK_LEAVE}
        </button>
      ) : null}
      <div ref={live} className="sr-only-live" role="status" aria-live="polite" />
    </section>
  );
}
