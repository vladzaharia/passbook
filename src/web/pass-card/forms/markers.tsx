import { Ban, ScanLine } from 'lucide-react';
import type { RefObject } from 'react';
import { FORMS_COPY } from './copy.ts';
import { useBox } from './use-box.ts';

interface Props {
  stage: RefObject<HTMLElement | null>;
  /** The code area, or for NO CODE HERE the part of the form that has none. */
  target: string;
  kind: 'code' | 'none';
}

/** The CODE chip and corner brackets over a code, or NO CODE HERE over a form with none. Never scaled. */
export function CodeMarker({ stage, target, kind }: Props) {
  const box = useBox(stage, target);
  const style = box
    ? { left: box.x, top: box.y, width: box.w, height: box.h }
    : { left: 0, top: 0, width: 0, height: 0 };
  return (
    <span className="pf-marker" data-kind={kind} data-placed={box ? '' : undefined} style={style}>
      {kind === 'code' ? <span className="pf-brackets" aria-hidden="true" /> : null}
      <span className="pf-chip">
        {kind === 'code' ? (
          <ScanLine size={12} aria-hidden="true" />
        ) : (
          <Ban size={12} aria-hidden="true" />
        )}
        {kind === 'code' ? FORMS_COPY.code : FORMS_COPY.noCode}
      </span>
    </span>
  );
}
