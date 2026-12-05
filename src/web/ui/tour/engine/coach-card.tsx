import * as Primitive from '@radix-ui/react-popover';
import { X } from 'lucide-react';
import { type KeyboardEvent, type RefObject, useEffect, useId, useRef } from 'react';
import type { TourStep } from '../../../../shared/tours/types.ts';
import { cn } from '../../../lib/cn.ts';
import { lookAt } from '../../../lib/gaze.ts';
import { Buddy } from '../../art/buddy.tsx';
import { Button } from '../../button.tsx';
import { IconButton } from '../../icon-button.tsx';
import { nameWrapper } from '../../popper-region.ts';

/** Past this many steps the dots give way to the `n of m` text alone. */
export const MAX_DOTS = 7;
/** A target ending left of this is the sidebar; the card sits to its right. */
const SIDEBAR_MAX = 320;
/** A target wider than this gets the card centred under it. */
const WIDE = 480;
/** The seated buddy's height, cleared when the card sits below a target. */
const BUDDY_H = 44;

export interface CoachCardProps {
  step: TourStep;
  /** 1-based place among the reachable steps, and how many there are. */
  n: number;
  m: number;
  canBack: boolean;
  last: boolean;
  /** The spotlit box, which the card is placed against. */
  anchor: RefObject<{ getBoundingClientRect(): DOMRect }>;
  /** The target's centre, for the buddy's eyes. */
  look: { x: number; y: number } | null;
  hidden: boolean;
  /** The card's positioned wrapper, for the engine to keep reachable. */
  onWrapper?: (el: HTMLElement | null) => void;
  onNext: () => void;
  onBack: () => void;
  onSkip: () => void;
  onEnd: () => void;
}

/**
 * The step's card: a kit popover on the spotlit box (a bottom sheet under 640 px), the buddy seated
 * on its top edge. It never closes on an outside click or focus; Esc and the close button end the
 * tour. Focus goes to the heading on every step; arrows move, Enter goes on.
 */
export function CoachCard(props: CoachCardProps) {
  const { step, n, m, canBack, last, anchor, look, hidden } = props;
  const titleId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const doing = step.kind === 'do';
  // Focus moves to the heading on every new step.
  // biome-ignore lint/correctness/useExhaustiveDependencies: step is the trigger
  useEffect(() => {
    if (hidden) return;
    // The popper mounts its content a frame later.
    const f = requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(f);
  }, [step, hidden]);
  useEffect(() => {
    const el = card.current;
    if (!el || !look) return;
    const r = el.getBoundingClientRect();
    const lx = lookAt(look.x, r);
    const ly = Math.max(-1, Math.min(1, (look.y - (r.top + r.height / 2)) / 160));
    el.style.setProperty('--wl-look', `${(lx * 2.4).toFixed(2)}px ${(ly * 1.6).toFixed(2)}px`);
  });
  // Beside a sidebar target, otherwise below with the seated buddy's height cleared; a wide target centres it.
  const at = anchor.current.getBoundingClientRect();
  const beside = at.right < SIDEBAR_MAX && at.left < 40;
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowRight' && !doing) props.onNext();
    else if (e.key === 'ArrowLeft' && canBack) props.onBack();
    else if (e.key === 'Enter' && e.target === heading.current) {
      if (doing) props.onSkip();
      else props.onNext();
    } else return;
    e.preventDefault();
  };
  return (
    <Primitive.Root open={!hidden}>
      <Primitive.Anchor virtualRef={anchor} />
      <Primitive.Portal>
        <Primitive.Content
          ref={(node) => {
            card.current = node;
            props.onWrapper?.(node?.parentElement ?? null);
            nameWrapper(node, 'Tour');
          }}
          data-tour-own
          aria-labelledby={titleId}
          side={beside ? 'right' : 'bottom'}
          align={!beside && at.width > WIDE ? 'center' : 'start'}
          sideOffset={beside ? 8 : 8 + BUDDY_H}
          collisionPadding={12}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          onInteractOutside={(e) => e.preventDefault()}
          onFocusOutside={(e) => e.preventDefault()}
          onEscapeKeyDown={(e) => {
            e.preventDefault();
            props.onEnd();
          }}
          onKeyDown={onKey}
          className="wl-pop wl-tour-card relative z-50 w-80 rounded-lg border bg-surface-overlay p-4 pt-5 text-sm text-fg shadow-elevation-2"
        >
          <Buddy
            key={doing ? 'do' : 'point'}
            size="sm"
            at="end"
            scene={doing ? 'nudge' : n === 1 ? 'explain' : 'nudge'}
            immediate
          />
          <div className="flex items-start gap-2">
            <h2
              id={titleId}
              ref={heading}
              tabIndex={-1}
              className="m-0 min-w-0 flex-1 text-sm font-semibold text-fg-strong outline-none"
            >
              {step.title}
            </h2>
            <IconButton
              label="End tour"
              size="sm"
              variant="ghost"
              className="-mt-1.5 -mr-2"
              icon={<X aria-hidden />}
              onClick={props.onEnd}
            />
          </div>
          <p className="mt-1 mb-0 text-sm text-fg">{step.body}</p>
          {doing ? <p className="mt-2 mb-0 text-xs text-fg-muted">Waiting for your click</p> : null}
          <div className="mt-4 flex items-center gap-3">
            {m <= MAX_DOTS ? <Dots n={n} m={m} /> : null}
            <span className="text-xs text-fg-muted tabular-nums">
              {n} of {m}
            </span>
            <div className="ml-auto flex gap-2">
              {canBack ? (
                <Button variant="ghost" size="sm" onClick={props.onBack}>
                  Back
                </Button>
              ) : null}
              {doing ? (
                <Button variant="outline" size="sm" onClick={props.onSkip}>
                  Skip step
                </Button>
              ) : (
                <Button size="sm" onClick={props.onNext}>
                  {last ? 'Done' : 'Next'}
                </Button>
              )}
            </div>
          </div>
        </Primitive.Content>
      </Primitive.Portal>
    </Primitive.Root>
  );
}

function Dots({ n, m }: { n: number; m: number }) {
  return (
    <span aria-hidden className="flex items-center gap-1">
      {Array.from({ length: m }, (_, i) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: the dots are positions, nothing else.
          key={i}
          className={cn(
            'wl-tour-dot h-1.5 rounded-full',
            i + 1 === n ? 'w-3.5 bg-accent' : 'w-1.5 bg-border-strong',
          )}
        />
      ))}
    </span>
  );
}
