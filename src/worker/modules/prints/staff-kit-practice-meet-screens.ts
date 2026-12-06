import { SCAN_COPY } from '../../../shared/copy/scan.ts';
import { COLORS } from './pdf-kit.ts';
import { type DeviceKind, deviceIcon } from './staff-kit-devices.ts';
import { ruleColor } from './staff-kit-guide.ts';
import { MEET_COPY } from './staff-kit-practice-copy-meet.ts';
import { factsOf } from './staff-kit-practice-facts.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import { heading, table } from './staff-kit-practice-meet-ui.ts';
import { TABLE_COPY, chip as titlePill } from './staff-kit-practice-table.ts';
import { pt, typeStyle } from './staff-kit-tokens.ts';

type Row = {
  name: string;
  lead: string;
  info?: readonly (readonly [string, string])[];
  note?: string;
};

/** One device: its drawing at left, then name, what it is for, labelled facts and a note. Returns the height; draws only when `draw`. */
function device(
  f: Flow,
  kind: DeviceKind,
  r: Row,
  x: number,
  y: number,
  w: number,
  draw: boolean,
): number {
  const p = f.page;
  const icon = pt(54);
  const tx = x + icon + pt(14);
  const tw = x + w - tx;
  const name = { ...typeStyle('heading', f.meta.size), size: pt(15), lh: 1.2 };
  const lead = {
    ...typeStyle('body', f.meta.size),
    font: 'semibold' as const,
    size: pt(11),
    lh: 1.3,
  };
  const label = typeStyle('eyebrow');
  const val = typeStyle('body', f.meta.size);
  const note = typeStyle('body', f.meta.size, COLORS.muted);
  const labelW = pt(66);
  let cy = y + pt(10);
  if (draw) deviceIcon(p, kind, x, cy, icon, ruleColor(f.meta));
  const put = (t: string, st: typeof val, px = tx, pw = tw): number => {
    const h = p.pen.paraHeight(t, pw, st);
    if (draw) p.para(t, px, cy, pw, st);
    return h;
  };
  cy += put(r.name, name) + pt(3);
  cy += put(r.lead, lead) + pt(5);
  for (const [l, v] of r.info ?? []) {
    if (draw) p.text(l, tx, cy + pt(1.5), label);
    cy += Math.max(p.pen.lineHeight(label), put(v, val, tx + labelW, tw - labelW)) + pt(3);
  }
  if (r.note) cy += put(r.note, note) + pt(3);
  return Math.max(cy - y, icon + pt(24)) + pt(6);
}

/** "This device is a screen": a drawn screen beside the line that only an admin changes a device. */
function fixedBox(f: Flow): void {
  const p = f.page;
  const pad = pt(10);
  const head = { ...typeStyle('heading', f.meta.size), size: pt(13), lh: 1.2 };
  const line = { ...typeStyle('body', f.meta.size), font: 'semibold' as const };
  const t1 = { ...typeStyle('body', f.meta.size), font: 'semibold' as const };
  const t2 = typeStyle('body', f.meta.size, COLORS.muted);
  const sw =
    Math.max(
      p.pen.measure(SCAN_COPY.boot.screenOnlyTitle, t1),
      p.pen.measure(SCAN_COPY.boot.screenOnlyLine, t2),
    ) + pt(22);
  const sh = pt(46);
  const h = sh + 2 * pad;
  f.need(h + pt(8));
  const y = f.y + pt(6);
  p.rect({ x: f.g.x, y, w: f.g.w, h }, { stroke: COLORS.hair, w: pt(1), r: pt(10) });
  const sx = f.g.x + pad;
  p.rect({ x: sx, y: y + pad, w: sw, h: sh }, { stroke: COLORS.ink, w: pt(1.25), r: pt(8) });
  const lh = p.pen.lineHeight(t1) + p.pen.lineHeight(t2);
  p.text(SCAN_COPY.boot.screenOnlyTitle, sx, y + pad + (sh - lh) / 2, t1, 'center', sw);
  p.text(
    SCAN_COPY.boot.screenOnlyLine,
    sx,
    y + pad + (sh - lh) / 2 + p.pen.lineHeight(t1),
    t2,
    'center',
    sw,
  );
  const tx = sx + sw + pt(18);
  const tw = f.g.x + f.g.w - pad - tx;
  const th = p.pen.lineHeight(head) + pt(3) + p.pen.paraHeight(MEET_COPY.screens.fixed, tw, line);
  let ty = y + (h - th) / 2;
  p.text(MEET_COPY.screens.fixedHead, tx, ty, head);
  ty += p.pen.lineHeight(head) + pt(3);
  p.para(MEET_COPY.screens.fixed, tx, ty, tw, line);
  f.y = y + h + pt(4);
}

/** D. Your screens: every device at this door in two columns, then who changes a device. */
export function screensPage(f: Flow, input: PracticeInput): void {
  const facts = factsOf(input);
  const s = MEET_COPY.screens;
  const R = s.rows;
  const rows: [DeviceKind, Row][] = [
    ...(facts.scanner ? [['scanner', R.scanner] as [DeviceKind, Row]] : []),
    ...(facts.desk ? [['operator', R.operator] as [DeviceKind, Row]] : []),
    ...(facts.monitor ? [['monitor', R.monitor] as [DeviceKind, Row]] : []),
    ...(facts.marquee ? [['marquee', R.marquee] as [DeviceKind, Row]] : []),
    ...(facts.lobby ? [['lobby', R.lobby] as [DeviceKind, Row]] : []),
    ...(facts.duo ? [['duo', R.duo] as [DeviceKind, Row]] : []),
    ...(facts.desk ? [['roll', R.roll] as [DeviceKind, Row]] : []),
  ];
  f.start(s.title, true, MEET_COPY.part.meet);
  titlePill(f, `${MEET_COPY.rehearsal} · 1 ${TABLE_COPY.minutes}`);
  const gap = pt(16);
  const one = rows.length === 1;
  const w = one ? f.g.w : (f.g.w - gap) / 2;
  for (let i = 0; i < rows.length; i += 2) {
    const pair = rows.slice(i, i + 2);
    const h = Math.max(...pair.map(([k, r]) => device(f, k, r, 0, 0, w, false)));
    f.need(h);
    pair.forEach(([k, r], j) => {
      const x = f.g.x + j * (w + gap);
      f.page.line(x, f.y, x + w, f.y, COLORS.hair, pt(0.75));
      device(f, k, r, x, f.y, w, true);
    });
    f.y += h;
  }
  if (facts.marquee) {
    heading(f, `${s.guestSees} · ${s.youDo}`);
    table(f, [0.4, 0.6], s.marquee);
  }
  fixedBox(f);
}
