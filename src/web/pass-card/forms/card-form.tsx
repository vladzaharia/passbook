import { useLayoutEffect, useRef } from 'react';
import { PAPER_SPECS } from '../../../passkit/template/paper.ts';
import { PAPER_CSS } from '../../paper/css.ts';
import { PaperTicket } from '../../paper/ticket.tsx';
import { usePaperCss } from '../../paper/use-paper-css.ts';
import { CodeMarker } from './markers.tsx';
import { DEFAULT_SCALE, type FormProps } from './types.ts';

/** The printed Card (CR80), front face only, at actual size by default (1 mm is 96/25.4 px). */
export function CardForm({ data, scale = DEFAULT_SCALE.card }: FormProps) {
  const stage = useRef<HTMLDivElement>(null);
  const inline = usePaperCss();
  const ticket = data.card;
  useLayoutEffect(() => {
    // PaperTicket draws both faces of a Card; the form shows the front.
    const faces = stage.current?.querySelectorAll<HTMLElement>('.pp-fit');
    faces?.forEach((f, i) => {
      f.hidden = i > 0;
    });
  });
  if (!ticket) return null;
  const mm = PAPER_SPECS[ticket.design.size].widthMm;
  return (
    <div
      ref={stage}
      className="pf-stage pf-print"
      data-form="card"
      style={{ width: `calc(${mm * scale} * 1mm)` }}
    >
      {inline ? <style>{PAPER_CSS}</style> : null}
      <PaperTicket {...ticket} />
      <CodeMarker stage={stage} target=".pp-qr, .pp-bar" kind="code" />
    </div>
  );
}
