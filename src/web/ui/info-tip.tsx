import { Info } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from './popover.tsx';

/**
 * A word the person may not know: an info button beside the label (never inside it, so the
 * control keeps its plain name). A toggletip: a click, tap, Enter or Space shows the meaning and
 * a second press, Escape or an outside click hides it; a mouse hover also shows it. Focus stays
 * on the button, and the text is announced through a live region beside it. A hover tip stays
 * while the pointer moves onto it (WCAG 1.4.13). The words show twice, in the popover and the
 * live region; the popover is aria-hidden, so a reader hears them once.
 */
export function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  // Opened by a mouse hover: the pointer leaving closes it, a click pins it.
  const hovered = useRef(false);
  const grace = useRef<ReturnType<typeof setTimeout>>(undefined);
  const stay = () => clearTimeout(grace.current);
  useEffect(() => () => clearTimeout(grace.current), []);
  const show = (next: boolean) => {
    stay();
    hovered.current = false;
    setOpen(next);
  };
  // Leaving the button or the tip waits a moment, so the pointer can cross the gap.
  const leave = () => {
    if (!hovered.current) return;
    stay();
    grace.current = setTimeout(() => show(false), 150);
  };
  return (
    <>
      <Popover open={open} onOpenChange={show}>
        <PopoverTrigger
          aria-label={label}
          // Not a dialog: the words are read from the live region, focus stays here.
          aria-haspopup="false"
          data-info-tip=""
          onClick={(e) => {
            if (!hovered.current) return;
            e.preventDefault();
            hovered.current = false;
          }}
          onPointerEnter={(e) => {
            if (e.pointerType !== 'mouse' || open) return;
            stay();
            hovered.current = true;
            setOpen(true);
          }}
          onPointerLeave={leave}
          className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full align-middle text-fg-muted hover:text-fg-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus pointer-coarse:-m-3 pointer-coarse:size-11"
        >
          <Info aria-hidden className="size-3.5" />
        </PopoverTrigger>
        <PopoverContent
          // The live region below carries the words; this is the visible copy.
          aria-hidden
          role="presentation"
          side="top"
          align="center"
          onOpenAutoFocus={(e) => e.preventDefault()}
          onPointerEnter={stay}
          onPointerLeave={leave}
          className="w-auto max-w-64 px-2.5 py-1.5 text-xs"
        >
          {children}
        </PopoverContent>
      </Popover>
      <span role="status" className="sr-only">
        {open ? children : null}
      </span>
    </>
  );
}
