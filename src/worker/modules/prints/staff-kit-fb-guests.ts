import { COLORS } from './pdf-kit.ts';
import { buddyFit } from './staff-kit-fb-cols.ts';
import { GUESTS_COPY, homeItems, type Sign, signs, st } from './staff-kit-fb-guests-copy.ts';
import { side } from './staff-kit-fb-guests-side.ts';
import { contentBottom } from './staff-kit-furniture.ts';
import type { KitPage } from './staff-kit-model.ts';
import { MEET_COPY } from './staff-kit-practice-copy-meet.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import { chip, TABLE_COPY } from './staff-kit-practice-table.ts';
import { pt, typeStyle, WHITE } from './staff-kit-tokens.ts';

/** One sign as the guest sees it: boxed icon, headline and its small line. Returns its height. */
function signBox(
  p: KitPage,
  s: Sign,
  x: number,
  y: number,
  w: number,
  f: Flow,
  h?: number,
): number {
  const { head, cap } = st(f);
  const tw = w - 11;
  const inner = p.pen.paraHeight(s.head, tw, head) + (s.sub ? p.pen.lineHeight(cap) : 0);
  const hh = h ?? inner + 4;
  p.rect({ x, y, w, h: hh }, { fill: WHITE, stroke: COLORS.ink, w: pt(1.25), r: 1.6 });
  p.icon(s.icon, x + 2.5, y + (hh - 4.5) / 2, 4.5, COLORS.ink);
  const ty = y + (hh - inner) / 2;
  const t = p.para(s.head, x + 9, ty, tw, head);
  if (s.sub) p.text(s.sub, x + 9, ty + t, { ...cap, color: COLORS.muted });
  return hh;
}

/** Lobby guests: what guests can press, each sign with what you do, then codes, walk-ins, groups and the staff menu. */
export function guestsPage(f: Flow, input: PracticeInput): void {
  f.start(GUESTS_COPY.title, true, MEET_COPY.part.real);
  chip(f, TABLE_COPY.read);
  canStrip(f, input);
  const gap = 8;
  const lw = (f.g.w - gap) * 0.55;
  const rx = f.g.x + lw + gap;
  const rw = f.g.w - lw - gap;
  const top = f.y + 2;
  const rh = side(f, f.page, rx, top, rw, input);
  const lh = table(f, input, f.g.x, top, lw, contentBottom(f.g) - top - 24);
  f.y = Math.max(top + rh, top + lh) + 4;
  buddyFit(f, 'ready', GUESTS_COPY.buddy);
}

/** A wash panel naming each button on the Lobby's home screen. */
function canStrip(f: Flow, input: PracticeInput): void {
  const items = homeItems(input);
  const { head } = st(f);
  const eb = { ...typeStyle('eyebrow', f.meta.size), color: COLORS.muted };
  const lab = 22;
  const lh = Math.max(5, f.page.pen.lineHeight(head));
  const place = (p: KitPage, x0: number, y0: number, w: number) => {
    let x = x0;
    let y = y0;
    for (const [icon, t] of items) {
      const iw = 5 + 1.5 + p.pen.measure(t, head) + 6;
      if (x > x0 && x + iw > x0 + w) {
        x = x0;
        y += lh + 2;
      }
      p.icon(icon, x, y + (lh - 5) / 2, 5, COLORS.ink);
      p.text(t, x + 6.5, y + (lh - p.pen.lineHeight(head)) / 2, head);
      x += iw;
    }
    return y - y0 + lh;
  };
  const h = place(f.blank(), 0, 0, f.g.w - lab - 8) + 8;
  f.need(h + 4);
  f.page.rect({ x: f.g.x, y: f.y, w: f.g.w, h }, { fill: COLORS.wash, r: 2.4 });
  f.page.para(GUESTS_COPY.guestsCan.toUpperCase(), f.g.x + 4, f.y + 4, lab - 4, eb);
  place(f.page, f.g.x + lab + 4, f.y + 4, f.g.w - lab - 8);
  f.y += h + 4;
}

/** The sign table: the sign at the left, what you do at the right; rows grow to fill the column. */
function table(
  f: Flow,
  input: PracticeInput,
  x: number,
  y0: number,
  w: number,
  room: number,
): number {
  const { body, sub } = st(f);
  const list = signs(input);
  const bw = w * 0.5;
  const scratch = f.blank();
  let y = y0;
  f.page.text(GUESTS_COPY.says, x, y, sub);
  y += f.page.pen.lineHeight(sub) + 2;
  const hs = list.map((s) =>
    Math.max(signBox(scratch, s, 0, 0, bw, f), scratch.pen.paraHeight(s.you, w - bw - 4, body)),
  );
  const total = hs.reduce((a, b) => a + b + 3, 0);
  const avail = room - (y - y0);
  const pad = total < avail ? Math.min(4, (avail - total) / list.length) : 0;
  list.forEach((s, i) => {
    const h = (hs[i] ?? 0) + pad;
    signBox(f.page, s, x, y, bw, f, h);
    const th = f.page.pen.paraHeight(s.you, w - bw - 4, body);
    f.page.para(s.you, x + bw + 4, y + (h - th) / 2, w - bw - 4, body);
    y += h + 1.5;
    f.page.line(x + bw, y, x + w, y, COLORS.hair, pt(0.75));
    y += 1.5;
  });
  return y - y0;
}
