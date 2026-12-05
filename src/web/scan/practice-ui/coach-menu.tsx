import { Ellipsis } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { COACH_MENU_COPY } from './copy.ts';

export type CoachMenuAction = 'skip' | 'pause' | 'end';

/** The coach's ⋯ menu: Skip step, Pause practice, End practice. */
export function CoachMenu({ onPick }: { onPick: (a: CoachMenuAction) => void }) {
  const [open, setOpen] = useState(false);
  const first = useRef<HTMLButtonElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open) first.current?.focus();
  }, [open]);
  const pick = (a: CoachMenuAction) => {
    setOpen(false);
    trigger.current?.focus();
    onPick(a);
  };
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="scan-coach-menu"
        aria-label={COACH_MENU_COPY.label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <Ellipsis aria-hidden size={20} />
      </button>
      {open ? (
        <div
          role="menu"
          className="scan-coach-menu-list"
          onKeyDown={(e) => {
            if (e.key !== 'Escape') return;
            setOpen(false);
            trigger.current?.focus();
          }}
        >
          {(['skip', 'pause', 'end'] as const).map((a, i) => (
            <button
              key={a}
              ref={i === 0 ? first : undefined}
              type="button"
              role="menuitem"
              onClick={() => pick(a)}
            >
              {COACH_MENU_COPY[a]}
            </button>
          ))}
        </div>
      ) : null}
    </>
  );
}
