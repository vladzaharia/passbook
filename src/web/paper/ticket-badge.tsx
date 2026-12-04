import type { CSSProperties } from 'react';
import { PAPER_SPECS } from '../../passkit/template/paper.ts';
import type { Box } from '../../passkit/template/paper-geometry.ts';
import { PAPER_COPY } from '../../shared/copy/print.ts';
import { badgeFront, badgeLayout, creditFits, helpItems, metaOptions } from './badge-layout.ts';
import {
  CodeMark,
  Credit,
  Photo,
  Plate,
  sheetProps,
  type TicketProps,
  Typed,
} from './ticket-parts.tsx';
import { footMeta } from './ticket-text.ts';

const at = (b: Box, extra: CSSProperties = {}): CSSProperties => ({
  left: `calc(var(--mm) * ${b.x})`,
  top: `calc(var(--mm) * ${b.y})`,
  width: `calc(var(--mm) * ${b.w})`,
  ...extra,
});
const clamp = (lines: number): CSSProperties => ({ '--lines': lines }) as unknown as CSSProperties;

function layoutOf(p: TicketProps) {
  const spec = PAPER_SPECS[p.design.size];
  return badgeLayout(spec.widthMm, spec.heightMm, p.content.kind === 'credential' ? 2 : 1);
}

/** Front: the photo leads, then the name, the role and what the door needs. */
export function BadgeFront({ p }: { p: TicketProps }) {
  const { content: c } = p;
  const L = layoutOf(p);
  const f = badgeFront(c);
  return (
    <article {...sheetProps(p, 'pp-card pp-bd-front')} data-face="front">
      <Plate
        p={p}
        style={{ position: 'absolute', ...at(L.plate), height: `calc(var(--mm) * ${L.plate.h})` }}
      />
      <div className="pp-bd-kicker" style={at(L.kicker)}>
        {[c.kicker, c.brand].join(' · ')}
      </div>
      <div
        className="pp-bd-photo"
        style={{ ...at(L.photo), height: `calc(var(--mm) * ${L.photo.h})` }}
      >
        <Photo p={p} size={L.photo.w} />
      </div>
      <div
        className="pp-bd-name"
        style={at(L.name, { ...clamp(L.name.lines), fontSize: `calc(var(--mm) * ${L.name.size})` })}
      >
        {f.name}
      </div>
      {f.role ? (
        <div className="pp-bd-role" style={at(L.role, clamp(L.role.lines))}>
          {f.role}
        </div>
      ) : null}
      <div className="pp-bd-details" style={at(L.details, clamp(L.details.lines))}>
        {f.details.slice(0, L.details.lines).map((d) => (
          <div key={d}>{d}</div>
        ))}
      </div>
    </article>
  );
}

/** Back: the code, its typed form and the card's one-line rule. */
export function BadgeBack({ p }: { p: TicketProps }) {
  const { content: c } = p;
  const L = layoutOf(p);
  const [, line] = PAPER_COPY.oneTicket(c.noun, c.once);
  const full = footMeta(c, p.issued);
  const whole = p.mark === 'none' || creditFits(L.note.w, full);
  const meta = whole
    ? full
    : (metaOptions(full).find((m) => creditFits(L.note.w, m, true)) ?? metaOptions(full).at(-1));
  const help = helpItems(c.help, L.note.w, 1.15);
  return (
    <article
      {...sheetProps(p, `pp-card pp-bd-back${L.portrait ? '' : ' pp-bd-land'}`)}
      data-face="back"
    >
      <div
        className="pp-bd-code"
        style={{ ...at(L.code), height: `calc(var(--mm) * ${L.code.h})` }}
      >
        <CodeMark p={p} />
      </div>
      <div className="pp-bd-note" style={at(L.note, { height: `calc(var(--mm) * ${L.note.h})` })}>
        <Typed p={p} />
        <p>{line}</p>
        {help.map((h) => (
          <p key={h} className="pp-bd-help" style={clamp(L.helpLines)}>
            {h}
          </p>
        ))}
        <div className="pp-bd-meta">
          <span>{meta}</span>
          <Credit mark={whole ? p.mark : 'small'} />
        </div>
      </div>
    </article>
  );
}
