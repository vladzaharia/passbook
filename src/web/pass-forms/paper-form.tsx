import { useRef } from 'react';
import { PAPER_SPECS } from '../../passkit/template/paper.ts';
import { PAPER_CSS } from '../paper/css.ts';
import { PaperTicket } from '../paper/ticket.tsx';
import { CodeMark } from '../paper/ticket-parts.tsx';
import { usePaperCss } from '../paper/use-paper-css.ts';
import { FORMS_COPY } from './copy.ts';
import { CodeMarker } from './markers.tsx';
import { DEFAULT_SCALE, type FormProps } from './types.ts';

interface PaperProps extends FormProps {
  /** The code at actual size beside the shrunken sheet. */
  loupe?: boolean | undefined;
}

/** The printed Paper sheet, shrunk to `scale` of its size, with the code drawn at actual size in a loupe. */
export function PaperForm({ data, scale = DEFAULT_SCALE.paper, loupe = true }: PaperProps) {
  const stage = useRef<HTMLDivElement>(null);
  const inline = usePaperCss();
  const ticket = data.paper;
  if (!ticket) return null;
  const mm = PAPER_SPECS[ticket.design.size].widthMm;
  return (
    <div className="pf-paper">
      <div
        ref={stage}
        className="pf-stage pf-print"
        data-form="paper"
        style={{ width: `calc(${mm * scale} * 1mm)` }}
      >
        {inline ? <style>{PAPER_CSS}</style> : null}
        <PaperTicket {...ticket} />
        <CodeMarker stage={stage} target=".pp-qr, .pp-bar" kind="code" within=".pp-tk" />
      </div>
      {loupe ? (
        <figure className="pf-loupe" aria-hidden="true">
          <div className="pf-loupe-code">
            {inline ? <style>{PAPER_CSS}</style> : null}
            <CodeMark p={ticket} />
          </div>
          <figcaption>{FORMS_COPY.loupe}</figcaption>
        </figure>
      ) : null}
    </div>
  );
}
