import { COLORS, type TextStyle } from './pdf-kit.ts';
import { arrow, disc, tablet } from './staff-kit-draw-fb.ts';
import { GUESTS_COPY, homeItems, K, st } from './staff-kit-fb-guests-copy.ts';
import { contentBottom } from './staff-kit-furniture.ts';
import { ruleColor } from './staff-kit-guide.ts';
import type { KitPage } from './staff-kit-model.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import { fillWith } from './staff-kit-practice-parts.ts';
import { pt, WHITE } from './staff-kit-tokens.ts';

/** Bold words joined by arrows, wrapping onto new lines. Returns the height. */
function chain(
  p: KitPage,
  parts: readonly string[],
  x: number,
  y: number,
  w: number,
  style: TextStyle,
): number {
  const lh = p.pen.lineHeight(style);
  let cx = x;
  let cy = y;
  parts.forEach((t, i) => {
    const tw = p.pen.measure(t, style);
    if (cx > x && cx + tw > x + w) {
      cx = x;
      cy += lh + 1;
    }
    p.text(t, cx, cy, style);
    cx += tw;
    if (i < parts.length - 1) {
      arrow(p, cx + 1.5, cx + 6, cy + lh / 2);
      cx += 7.5;
    }
  });
  return cy - y + lh;
}

/** Guest codes, walk-ins and groups when the door uses them, then the staff menu card. Returns the height. */
export function side(
  f: Flow,
  p: KitPage,
  x: number,
  y0: number,
  w: number,
  input: PracticeInput,
): number {
  const { body, head, sub } = st(f);
  const acc = ruleColor(f.meta);
  const mods = input.door.modules;
  const G = GUESTS_COPY;
  let y = y0;
  const title = (t: string) => {
    p.text(t, x, y, sub);
    y += p.pen.lineHeight(sub) + 1.5;
  };
  if (mods.includes('visitors')) {
    title(G.guestCodes);
    y +=
      chain(
        p,
        [
          K.code.title,
          fillWith(K.code.guestOf, { host: G.host }),
          fillWith(K.code.hostTold, { host: G.host }),
        ],
        x,
        y,
        w,
        head,
      ) + 4;
    title(G.walkIns);
    let cx = x;
    const lh = p.pen.lineHeight(head);
    K.walkIn.steps.split(' · ').forEach((t, i) => {
      const tw = 5.5 + p.pen.measure(t, head) + 4;
      if (cx > x && cx + tw > x + w) {
        cx = x;
        y += lh + 1.5;
      }
      disc(p, cx, y + (lh - 4.4) / 2, String(i + 1), acc);
      p.text(t, cx + 5.5, y, head);
      cx += tw;
    });
    y += lh + 2;
    y += p.para(`${K.walkIn.forMinor}.`, x, y, w, body);
    y += p.para(G.help, x, y, w, { ...body, font: 'semibold' as const });
    y += p.para(`${K.handoff.scanToAdd}.`, x, y, w, body) + 4;
  }
  if (mods.includes('groups')) {
    title(G.groups);
    y +=
      chain(
        p,
        [K.group.whosHere, K.group.howMany, fillWith(K.group.checkInN, { n: '3' })],
        x,
        y,
        w,
        head,
      ) + 4;
  }
  y += menu(f, p, x, y + 1, w) + 6;
  const room = contentBottom(f.g) - 24 - y;
  if (room > 40) y += home(f, p, x, y, w, Math.min(room, w * 0.75), input);
  return y - y0;
}

/** The Lobby's home screen as guests see it: the welcome, then one button per thing they can do. */
function home(
  f: Flow,
  p: KitPage,
  x: number,
  y: number,
  w: number,
  h: number,
  input: PracticeInput,
): number {
  const { head, sub } = st(f);
  const items = homeItems(input);
  const cols = items.length > 4 ? 2 : 1;
  const rows = Math.ceil(items.length / cols);
  const bh = 8;
  const fit = Math.min(h, 3 + 4 + p.pen.lineHeight(sub) + 4 + rows * (bh + 2) + 3 + 3);
  const s = tablet(p, { x, y, w, h: fit });
  const top = s.y + 4 + p.pen.lineHeight(sub) + 4;
  const bw = (s.w - 6 - 3) / cols;
  p.text(f.meta.orgName, s.x, s.y + 4, sub, 'center', s.w);
  items.forEach(([icon, t], i) => {
    const bx = s.x + 3 + (i % cols) * (bw + 3);
    const by = top + Math.floor(i / cols) * (bh + 2);
    p.rect(
      { x: bx, y: by, w: bw, h: bh },
      { stroke: COLORS.ink, w: pt(1), r: 1.6, fill: i === 0 ? COLORS.wash : WHITE },
    );
    p.icon(icon, bx + 2, by + (bh - 4) / 2, 4, COLORS.ink);
    p.para(t, bx + 7.5, by + (bh - p.pen.paraHeight(t, bw - 9, head)) / 2, bw - 9, head);
  });
  return fit;
}

/** The staff menu card: the corner to hold, drawn, then what each choice does. */
function menu(f: Flow, p: KitPage, x: number, y0: number, w: number): number {
  const { body, head, sub, cap } = st(f);
  const G = GUESTS_COPY;
  const acc = ruleColor(f.meta);
  const iw = w - 8;
  const tw = 22;
  const hold = p.pen.paraHeight(G.hold, iw - tw - 4, body);
  const lines: [string, string][] = [
    [`${G.pause} · ${K.state.paused}`, ''],
    [K.staff.admitAnyway, G.admit],
    [K.staff.exit, G.unpair],
  ];
  const lineH = (l: [string, string]) =>
    p.pen.paraHeight(l[0], iw, head) + (l[1] ? p.pen.paraHeight(l[1], iw, body) : 0);
  const h =
    4 +
    p.pen.lineHeight(sub) +
    2 +
    Math.max(tw * 0.7, hold) +
    3 +
    lines.reduce((a, l) => a + lineH(l) + 1, 0) +
    3;
  p.rect({ x, y: y0, w, h }, { stroke: COLORS.ink, w: pt(1.25), r: 2.4 });
  let y = y0 + 4;
  p.text(G.menu, x + 4, y, sub);
  y += p.pen.lineHeight(sub) + 2;
  const s = tablet(p, { x: x + 4, y, w: tw, h: tw * 0.7 });
  p.rect({ x: s.x, y: s.y, w: 5, h: 5 }, { stroke: acc, w: pt(1), r: 2.5, dash: [pt(2), pt(1.5)] });
  p.icon('pointer', s.x + 1.5, s.y + 1.5, 4.5, COLORS.ink);
  p.text(
    G.secs,
    s.x + s.w - 1,
    s.y + s.h - p.pen.lineHeight(cap),
    { ...cap, color: acc },
    'right',
    0,
  );
  p.para(G.hold, x + 4 + tw + 4, y + (tw * 0.7 - hold) / 2, iw - tw - 4, body);
  y += Math.max(tw * 0.7, hold) + 3;
  for (const l of lines) {
    const hh = p.para(l[0], x + 4, y, iw, head);
    if (l[1]) p.para(l[1], x + 4, y + hh, iw, body);
    y += lineH(l) + 1;
  }
  return h;
}
