import { COLORS } from './pdf-kit.ts';
import { inputBar, walletButton } from './staff-kit-camera.ts';
import { ruleColor, tickBox } from './staff-kit-guide.ts';
import type { KitPage } from './staff-kit-model.ts';
import { PACK_COPY } from './staff-kit-practice-copy.ts';
import { MEET_COPY } from './staff-kit-practice-copy-meet.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import {
  cameraGlass,
  emailArt,
  emailH,
  FORM_ICON,
  passTile,
  type TileText,
  tileH,
} from './staff-kit-practice-meet-accepted-art.ts';
import { formCards } from './staff-kit-practice-meet-accepted-forms.ts';
import { ruleHead } from './staff-kit-practice-meet-ui.ts';
import { chip as titlePill } from './staff-kit-practice-table.ts';
import { arrow, deviceFrame, stepDisc } from './staff-kit-shapes.ts';
import { speech } from './staff-kit-stage.ts';
import { pt, typeStyle } from './staff-kit-tokens.ts';

const EYEBROW = MEET_COPY.part.meet;
const A = MEET_COPY.accepted;
type Box = { x: number; y: number; w: number; h: number };
type Tpl = PracticeInput['templates'][number];

const subOf = (t: Tpl): string => t.art.fields[0]?.value ?? '';

/** G. Accepted passes: what this door takes, how staff open the stack, and the forms of one pass. */
export function acceptedPage(f: Flow, input: PracticeInput): void {
  if (!input.templates[0]) return;
  f.start(A.title, true, EYEBROW);
  titlePill(f, `${MEET_COPY.rehearsal} · 30 ${MEET_COPY.sec}`);
  let p = f.page;
  const accent = ruleColor(f.meta);
  const sz = f.meta.size;
  const tt: TileText = {
    name: { ...typeStyle('heading', sz), size: pt(12), lh: 1.15 },
    sub: { ...typeStyle('body', sz), size: pt(9.5) },
    code: { ...typeStyle('code', sz), size: pt(8) },
  };
  const tpl = input.templates;
  const t0 = tpl[0] as Tpl;
  // We accept: tiles four to a row; the Buddy takes the last cell of the first row.
  let y = ruleHead(f, A.weAccept, f.g.x, f.y, f.g.w);
  const gap = pt(9);
  const cw = (f.g.w - 3 * gap) / 4;
  const cells: (Tpl | null)[] = [...tpl.slice(0, 3), null, ...tpl.slice(3)];
  for (let i = 0; i < cells.length; i += 4) {
    const row = cells.slice(i, i + 4);
    const h = Math.max(...row.map((t) => (t ? tileH(p, cw, t.name, subOf(t), tt) : pt(60))));
    f.y = y;
    f.need(h);
    p = f.page;
    y = f.y;
    row.forEach((t, j) => {
      const x = f.g.x + j * (cw + gap);
      if (t) passTile(p, { x, y, w: cw, h }, t.name, subOf(t), accent, tt);
      else buddyCell(f, { x, y, w: cw, h });
    });
    y += h + gap;
  }
  // On a tablet: the camera with the wallet, then the panel.
  y = ruleHead(f, A.onTablet, f.g.x, y + pt(4), f.g.w);
  const tw = f.g.w * 0.44;
  const th = tw * 0.52;
  const step = stepText(f);
  const n = tpl.length;
  const capH =
    Math.max(step.h(`${A.tap} ${A.count(n)}`, A.bar, tw), step.h(A.thisPassChip, A.thisPass, tw)) +
    pt(2);
  f.y = y;
  f.need(th + pt(12) + capH);
  p = f.page;
  y = f.y;
  const left = deviceFrame(p, { x: f.g.x, y, w: tw, h: th }, 'tablet');
  const bar = liveCamera(
    p,
    { x: left.x + pt(3), y: left.y + pt(3), w: left.w - pt(6), h: left.h - pt(6) },
    pt(18),
    accent,
  );
  walletButton(p, bar, accent, { label: A.count(n), st: tt.sub });
  arrow(p, f.g.x + f.g.w / 2 - pt(8), y + th / 2, f.g.x + f.g.w / 2 + pt(8), y + th / 2);
  const rx = f.g.x + f.g.w - tw;
  panel(f, deviceFrame(p, { x: rx, y, w: tw, h: th }, 'tablet'), t0, n, accent, tt);
  y += th + pt(10);
  step.draw(1, f.g.x, y, `${A.tap} ${A.count(n)}`, A.bar, tw);
  step.draw(2, rx, y, A.thisPassChip, A.thisPass, tw);
  // On a phone, beside the forms of one pass.
  f.y = y + capH + pt(6);
  const lw = f.g.w * 0.38;
  const fx = f.g.x + f.g.w * 0.405;
  const fw = f.g.x + f.g.w - fx;
  const forms = formCards(f, input, fx, fw, tt, false);
  const pw = (lw - pt(26)) / 2;
  const ph = pw * 1.75;
  const phoneH = ph + pt(12) + step.h(A.next, A.swipe, pw) + pt(12) + pt(36);
  f.need(Math.max(phoneH, forms) + pt(28));
  p = f.page;
  const top = f.y;
  y = ruleHead(f, A.onPhone, f.g.x, top, lw);
  const camS = deviceFrame(p, { x: f.g.x, y, w: pw, h: ph }, 'phone');
  const g = { x: camS.x + pt(3), y: camS.y + pt(3), w: camS.w - pt(6), h: camS.h - pt(6) };
  walletButton(p, liveCamera(p, g, pt(16), accent, false), accent);
  arrow(p, f.g.x + pw + pt(5), y + ph / 2, f.g.x + pw + pt(21), y + ph / 2);
  const sx = f.g.x + lw - pw;
  sheetPhone(f, deviceFrame(p, { x: sx, y, w: pw, h: ph }, 'phone'), tpl[1] ?? t0, accent, tt);
  y += ph + pt(12);
  step.draw(3, f.g.x, y, A.tapWallet, '', pw);
  step.draw(4, sx, y, A.next, A.swipe, pw);
  y += step.h(A.next, A.swipe, pw) + pt(12);
  trainer(f, { x: f.g.x, y, w: lw, h: pt(36) });
  const fy = ruleHead(f, A.formsOf, fx, top, fw);
  const end = fy + formCards(f, input, fx, fw, tt, true, fy);
  f.y = Math.max(y + pt(36), end) + pt(8);
}

function buddyCell(f: Flow, b: Box): void {
  const st = { ...typeStyle('action', f.meta.size), size: pt(10.5), lh: 1.2 };
  const bs = pt(34);
  const sp = speech(
    f.page,
    b.x,
    b.y + b.h / 2,
    MEET_COPY.coachAccepted,
    st,
    'right',
    b.w - bs - pt(6),
  );
  f.page.buddy({ x: sp.x + sp.w + pt(6), y: b.y + (b.h - bs) / 2, w: bs, h: bs }, 'ready');
}

/** A step under a screen: the numbered disc, a bold head and the line under it. */
function stepText(f: Flow) {
  const head = { ...typeStyle('action', f.meta.size), size: pt(11), lh: 1.2 };
  const body = { ...typeStyle('body', f.meta.size), size: pt(10.5) };
  const num = { ...typeStyle('code', f.meta.size), size: pt(11), lh: 1.2 };
  const d = pt(19);
  const h = (t: string, b: string, w: number): number =>
    f.page.pen.paraHeight(t, w - d - pt(8), head) +
    (b ? f.page.pen.paraHeight(b, w - d - pt(8), body) : 0);
  const draw = (i: number, x: number, y: number, t: string, b: string, w: number): void => {
    stepDisc(f.page, x, y, d, String(i), ruleColor(f.meta), num);
    const hh = f.page.para(t, x + d + pt(8), y, w - d - pt(8), head);
    if (b) f.page.para(b, x + d + pt(8), y + hh, w - d - pt(8), body);
  };
  return { h, draw };
}

/** The live camera in glass `g` with its input bar `h` tall. Returns the bar. */
function liveCamera(p: KitPage, g: Box, h: number, accent: string, reader = true): Box {
  const bottom = g.y + g.h - h - pt(3) - pt(5);
  cameraGlass(p, g, accent, {
    x: g.x + pt(8),
    y: g.y + pt(8),
    w: g.w - pt(16),
    h: bottom - g.y - pt(8),
  });
  return inputBar(p, g, h, { reader });
}

/** The Accepted passes panel beside the live camera: stack, position, forms and the pass. */
function panel(f: Flow, s: Box, t: Tpl, n: number, accent: string, tt: TileText): void {
  const p = f.page;
  const cam = { x: s.x + pt(3), y: s.y + pt(3), w: s.w * 0.42, h: s.h - pt(6) };
  cameraGlass(p, cam, accent, {
    x: cam.x + pt(8),
    y: cam.y + pt(8),
    w: cam.w - pt(16),
    h: cam.h - pt(16),
  });
  const x = cam.x + cam.w + pt(6);
  const w = s.x + s.w - pt(5) - x;
  const sm = { ...tt.sub, size: pt(7) };
  const bold = { ...sm, font: 'semibold' as const };
  let y = s.y + pt(5);
  p.text(A.title, x, y, { ...bold, size: pt(8.5) });
  const xs = pt(3.5);
  p.line(x + w - xs, y + pt(1), x + w, y + pt(1) + xs, COLORS.ink, pt(1));
  p.line(x + w, y + pt(1), x + w - xs, y + pt(1) + xs, COLORS.ink, pt(1));
  y += p.pen.lineHeight(bold) + pt(3);
  p.text(`‹ ${t.name}`, x, y, { ...bold, size: pt(9) }, 'left', w * 0.55);
  const cw = p.pen.measure(A.thisPassChip, sm) + pt(8);
  p.rect(
    { x: x + w - cw - pt(6), y: y - pt(1), w: cw, h: p.pen.lineHeight(sm) + pt(2) },
    { stroke: accent, w: pt(0.75), r: pt(5) },
  );
  p.text(A.thisPassChip, x + w - cw - pt(6), y, sm, 'center', cw);
  p.text('›', x + w - pt(3), y, { ...bold, size: pt(9) });
  y += p.pen.lineHeight(bold) + pt(3);
  for (let i = 0; i < Math.min(n, 3); i++)
    p.rect(
      { x: x + i * pt(6), y: y + pt(1.5), w: pt(3.5), h: pt(3.5) },
      { ...(i ? { stroke: COLORS.ink, w: pt(0.6) } : { fill: COLORS.ink }), r: pt(1.75) },
    );
  p.text(A.position(1, n), x, y, bold, 'right', w);
  y += p.pen.lineHeight(sm) + pt(3);
  const ic = pt(7);
  Object.values(FORM_ICON).forEach((k, i) => {
    p.icon(k, x + i * (ic + pt(6)), y, ic, COLORS.ink);
  });
  p.line(x, y + ic + pt(3), x + ic, y + ic + pt(3), accent, pt(1.5));
  p.line(x, y + ic + pt(4), x + w, y + ic + pt(4), COLORS.hair, pt(0.5));
  y += ic + pt(7);
  const askH = p.pen.lineHeight(bold) + pt(2);
  const tile = { x, y, w, h: s.y + s.h - pt(5) - askH - y };
  passTile(p, tile, t.name, subOf(t), accent, {
    ...tt,
    name: { ...tt.name, size: pt(9.5) },
    sub: sm,
  });
  p.text(A.ask.wallet, x, tile.y + tile.h + pt(3), bold, 'left', w);
}

/** The phone with the Accepted passes sheet open on the email form. */
function sheetPhone(f: Flow, s: Box, t: Tpl, accent: string, tt: TileText): void {
  const p = f.page;
  const sh = { x: s.x + pt(3), y: s.y + s.h * 0.06, w: s.w - pt(6), h: s.h * 0.94 - pt(3) };
  p.rect(sh, { stroke: COLORS.ink, w: pt(0.75), r: pt(8) });
  p.rect(
    { x: sh.x + sh.w / 2 - pt(8), y: sh.y + pt(4), w: pt(16), h: pt(2.5) },
    { fill: COLORS.ink, r: pt(1.25) },
  );
  const bold = { ...tt.sub, size: pt(9.5), font: 'semibold' as const };
  let y = sh.y + pt(11);
  p.text(`‹ ${t.name}`, sh.x + pt(5), y, bold, 'left', sh.w - pt(16));
  p.text('›', sh.x + sh.w - pt(8), y, bold);
  y += p.pen.lineHeight(bold) + pt(5);
  const ic = pt(8);
  const step = (sh.w - pt(10) - ic) / 4;
  Object.values(FORM_ICON).forEach((k, i) => {
    p.icon(k, sh.x + pt(5) + i * step, y, ic, COLORS.ink);
  });
  p.line(
    sh.x + pt(5) + step,
    y + ic + pt(3),
    sh.x + pt(5) + step + ic,
    y + ic + pt(3),
    accent,
    pt(1.5),
  );
  y += ic + pt(8);
  const small = { ...tt.code, size: pt(5.5) };
  const st = { ...tt.sub, size: pt(7), font: 'semibold' as const };
  const eh = emailH(p, st, small);
  emailArt(p, { x: sh.x + pt(5), y, w: sh.w - pt(10), h: eh }, st, small);
  p.para(A.ask.email, sh.x + pt(5), y + eh + pt(5), sh.w - pt(10), st);
}

function trainer(f: Flow, b: Box): void {
  const p = f.page;
  p.rect(b, { stroke: COLORS.ink, w: pt(1), r: pt(6) });
  const st = { ...typeStyle('action', f.meta.size), size: pt(11) };
  const lh = p.pen.lineHeight(st);
  p.text(PACK_COPY.trainer, b.x + pt(10), b.y + (b.h - lh) / 2, st);
  const lx = b.x + pt(10) + p.pen.measure(PACK_COPY.trainer, st) + pt(14);
  p.line(
    lx,
    b.y + b.h / 2 + lh * 0.45,
    b.x + b.w - pt(40),
    b.y + b.h / 2 + lh * 0.45,
    COLORS.ink,
    pt(0.75),
  );
  tickBox(p, b.x + b.w - pt(24), b.y + (b.h - pt(10)) / 2, ruleColor(f.meta));
}
