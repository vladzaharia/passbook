import { CUSTOMER_COPY } from '../../../shared/copy/scan-customer.ts';
import { KIOSK_COPY } from '../../../shared/copy/scan-kiosk.ts';
import { COLORS, type TextStyle } from './pdf-kit.ts';
import { arrow, disc, tablet } from './staff-kit-draw-fb.ts';
import { buddyFit } from './staff-kit-fb-cols.ts';
import { contentBottom } from './staff-kit-furniture.ts';
import { ruleColor } from './staff-kit-guide.ts';
import type { KitPage } from './staff-kit-model.ts';
import { MEET_COPY } from './staff-kit-practice-copy-meet.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import { fillWith } from './staff-kit-practice-parts.ts';
import { chip, TABLE_COPY } from './staff-kit-practice-table.ts';
import { pt, typeStyle, WHITE } from './staff-kit-tokens.ts';

const K = KIOSK_COPY;
/** Words this page adds; everything the Lobby shows comes from its own copy. */
const GUESTS_COPY = {
  title: 'Lobby guests',
  guestsCan: 'Guests can',
  says: 'When the Lobby says',
  nothing: 'Nothing.',
  scan: 'Scan their pass on your device. It says why.',
  find: 'Look them up by name.',
  paused: 'Help them, or wait a minute.',
  code: 'Check who they are visiting.',
  go: 'Go. They are waiting.',
  still: 'Nothing. It goes home.',
  back: 'It is paused.',
  offline: 'Check them in on your device.',
  hours: 'Hours, not a fault.',
  guestCodes: 'Guest codes',
  walkIns: 'Walk-ins',
  help: 'Help them read. Never sign for them.',
  groups: 'Groups',
  menu: 'Staff menu',
  hold: 'Hold the top-left corner, over the logo, for 2 seconds.',
  secs: '2 s',
  pause: 'Pause',
  admit: 'the last guest it refused. Check why on your device first.',
  unpair: 'forgets the Lobby. Close with Pause instead.',
  host: 'Jess Moreno',
  guest: 'Taylor',
  opens: 'Sat 6:30 PM',
  buddy: 'The Lobby is polite. You see why.',
} as const;

interface Sign {
  icon: string;
  head: string;
  sub?: string;
  you: string;
}

function signs(input: PracticeInput): Sign[] {
  const visitors = input.door.modules.includes('visitors');
  const G = GUESTS_COPY;
  return [
    {
      icon: 'circle-check',
      head: fillWith(K.pass.greet, { name: G.guest }),
      sub: K.pass.in,
      you: G.nothing,
    },
    { icon: 'triangle-exclamation-point', head: CUSTOMER_COPY.refusedLine, you: G.scan },
    { icon: 'user-round-x', head: K.findMe.notFound, you: G.find },
    { icon: 'square-pause', head: K.findMe.lockedTitle, you: G.paused },
    ...(visitors ? [{ icon: 'hash', head: K.code.bad, you: G.code }] : []),
    { icon: 'siren', head: K.help.title, you: G.go },
    { icon: 'clock', head: K.state.still, you: G.still },
    { icon: 'pause', head: K.state.paused, you: G.back },
    { icon: 'cloud-off', head: CUSTOMER_COPY.reconnecting, you: G.offline },
    {
      icon: 'calendar-x',
      head: K.state.closed,
      sub: fillWith(K.state.opens, { when: G.opens }),
      you: G.hours,
    },
  ];
}

const st = (f: Flow) => ({
  body: typeStyle('body', f.meta.size),
  head: typeStyle('action', f.meta.size),
  cap: typeStyle('caption', f.meta.size),
  sub: typeStyle('heading', f.meta.size),
});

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

/** The Lobby's home buttons this door shows, each with its icon. */
function homeItems(input: PracticeInput): [string, string][] {
  const mods = input.door.modules;
  const visitors = mods.includes('visitors');
  return [
    ['wallet', K.home.welcome],
    ['search', K.home.findMe],
    ...(visitors
      ? ([
          ['hash', K.home.haveCode],
          ['user-round', K.home.newHere],
        ] as [string, string][])
      : []),
    ...(mods.includes('ins_outs') ? ([['log-out', K.home.leaving]] as [string, string][]) : []),
    ['siren', K.home.help],
    ['pointer', K.home.access],
  ];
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

/** Guest codes, walk-ins and groups when the door uses them, then the staff menu card. Returns the height. */
function side(f: Flow, p: KitPage, x: number, y0: number, w: number, input: PracticeInput): number {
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
