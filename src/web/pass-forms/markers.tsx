import { Ban, ScanLine } from 'lucide-react';
import { type RefObject, useLayoutEffect, useRef, useState } from 'react';
import { FORMS_COPY } from './copy.ts';
import { placeChip } from './place.ts';
import { useMeasured } from './use-box.ts';

interface Props {
  stage: RefObject<HTMLElement | null>;
  /** The code area, or for NO CODE HERE the part of the form that has none. */
  target: string;
  kind: 'code' | 'none';
  /** The card the code sits on, when the chip must stay on it rather than anywhere in the form. */
  within?: string | undefined;
}

/** The CODE chip and corner brackets over a code, or NO CODE HERE over a form with none. Never scaled; the chip keeps inside the form and off text. */
export function CodeMarker({ stage, target, kind, within }: Props) {
  const m = useMeasured(stage, target, within);
  const chip = useRef<HTMLSpanElement>(null);
  const [size, setSize] = useState({ w: 96, h: 22 });
  useLayoutEffect(() => {
    const el = chip.current;
    if (el && (el.offsetWidth !== size.w || el.offsetHeight !== size.h)) {
      setSize({ w: el.offsetWidth, h: el.offsetHeight });
    }
  }, [size]);
  const at = m
    ? placeChip(m.box, size, m.bounds, m.avoid, { keep: m.keep, inside: kind === 'none' })
    : { x: 0, y: 0 };
  const label = kind === 'code' ? FORMS_COPY.code : FORMS_COPY.noCode;
  return (
    <>
      <span
        className="pf-marker"
        data-kind={kind}
        data-placed={m ? '' : undefined}
        style={m ? { left: m.box.x, top: m.box.y, width: m.box.w, height: m.box.h } : undefined}
      >
        {kind === 'code' ? <span className="pf-brackets" aria-hidden="true" /> : null}
      </span>
      <span
        ref={chip}
        className="pf-chip"
        role="img"
        aria-label={kind === 'code' ? FORMS_COPY.codeLabel : FORMS_COPY.noCodeLabel}
        data-placed={m ? '' : undefined}
        style={{ left: at.x, top: at.y }}
      >
        {kind === 'code' ? (
          <ScanLine size={12} aria-hidden="true" />
        ) : (
          <Ban size={12} aria-hidden="true" />
        )}
        <span aria-hidden="true">{label}</span>
      </span>
    </>
  );
}
