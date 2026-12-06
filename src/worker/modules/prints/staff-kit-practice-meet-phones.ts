import { SCAN_COPY } from '../../../shared/copy/scan.ts';
import { SCAN_BADGE_COPY } from '../../../shared/copy/scan-badges.ts';
import { ROLE_NAME } from '../../../shared/copy/scan-practice.ts';
import { SCAN_STAFF_COPY } from '../../../shared/copy/scan-staff.ts';
import { PERSONAS } from '../../../shared/staff-training/personas.ts';
import { COLORS } from './pdf-kit.ts';
import { CAMERA_WASH, cameraScreen } from './staff-kit-camera.ts';
import { ruleColor } from './staff-kit-guide.ts';
import type { KitPage } from './staff-kit-model.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import {
  arrow,
  type ChipStyle,
  chip,
  chipSize,
  disc,
  screenCard,
  stepDisc,
} from './staff-kit-shapes.ts';
import { pt, typeStyle, VERDICT_COLORS, WHITE } from './staff-kit-tokens.ts';

type Box = { x: number; y: number; w: number; h: number };
/** One phone screen: `b` is the content box, `card` the whole phone. */
export type Screen = (p: KitPage, b: Box, card: Box) => void;
const SAM = PERSONAS.sam.name ?? '';
const DREW = PERSONAS.drew.name ?? '';
const TAYLOR = PERSONAS.p1.name ?? '';
const initials = (n: string): string =>
  n
    .split(/\s+/)
    .map((w) => w[0] ?? '')
    .join('');

/** What the phone screens draw: a title, PIN dots, name rows, the camera's aim. */
export function screens(f: Flow) {
  const accent = ruleColor(f.meta);
  const small = f.meta.size !== 'large';
  const title = {
    ...typeStyle('body', f.meta.size),
    font: 'semibold' as const,
    size: pt(small ? 11 : 12),
    lh: 1.2,
  };
  const meta = typeStyle('body', f.meta.size, COLORS.muted);
  const btn: ChipStyle = {
    st: { ...typeStyle('body', f.meta.size), font: 'semibold', lh: 1.2 },
    r: pt(5),
    padX: pt(8),
    padY: pt(3),
  };
  const head = (p: KitPage, b: Box, t: string): number =>
    p.para(t, b.x, b.y, b.w, title, 2) + pt(5);
  const dots = (p: KitPage, cx: number, y: number, on: number): void => {
    const d = pt(7);
    const step = pt(12);
    const x0 = cx - (5 * step) / 2;
    for (let i = 0; i < 6; i++)
      disc(
        p,
        x0 + i * step,
        y + d / 2,
        d,
        i < on ? { fill: COLORS.ink } : { stroke: COLORS.ink, w: pt(1) },
      );
  };
  const person = (p: KitPage, x: number, y: number, w: number, n: string, on: boolean): void => {
    const h = pt(19);
    p.rect(
      { x, y, w, h },
      on ? { stroke: accent, w: pt(2), r: pt(5) } : { stroke: COLORS.hair, w: pt(1), r: pt(5) },
    );
    const st = { ...typeStyle('body', f.meta.size), font: 'semibold' as const, lh: 1.2 };
    const d = pt(12);
    disc(p, x + pt(5) + d / 2, y + h / 2, d, { stroke: COLORS.ink, w: pt(0.75) });
    const ey = typeStyle('eyebrow');
    p.text(initials(n), x + pt(5), y + (h - p.pen.lineHeight(ey)) / 2, ey, 'center', d);
    p.text(n, x + pt(22), y + (h - p.pen.lineHeight(st)) / 2, st);
  };
  const capsule = (t: string, sub?: string) => ({
    capsule: {
      title: t,
      ...(sub ? { sub } : {}),
      st: { ...title, size: pt(small ? 8 : 9) },
      subSt: { ...meta, size: pt(small ? 6.5 : 7.5) },
    },
  });
  const link = {
    ...typeStyle('body', f.meta.size, accent),
    font: 'semibold' as const,
    size: pt(8),
  };
  const linkAt = (p: KitPage, t: string, x: number, y: number, w: number): void => {
    p.text(t, x, y, link, 'center', w);
    const tw = p.pen.measure(t, link);
    const ly = y + p.pen.lineHeight(link) - pt(1);
    p.line(x + (w - tw) / 2, ly, x + (w + tw) / 2, ly, accent, pt(0.6));
  };
  /** A wide button near the bottom of the screen, ringed as the one to tap. */
  const tapButton = (p: KitPage, b: Box, t: string): void => {
    const st = { ...title, size: pt(small ? 8.5 : 9.5) };
    const h = pt(19);
    const y = b.y + b.h - h - pt(2);
    p.rect(
      { x: b.x - pt(2), y: y - pt(2), w: b.w + pt(4), h: h + pt(4) },
      { stroke: accent, w: pt(2), r: pt(7) },
    );
    p.rect({ x: b.x, y, w: b.w, h }, { fill: WHITE, stroke: COLORS.ink, w: pt(1), r: pt(5) });
    p.text(t, b.x, y + (h - p.pen.lineHeight(st)) / 2, st, 'center', b.w);
  };
  const keypad = (p: KitPage, b: Box, top: number, bottom: number): void => {
    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '\u232b'];
    const g = pt(3);
    const kw = (b.w - 2 * g) / 3;
    const kh = Math.min(pt(15), (bottom - top - 3 * g) / 4);
    const st = { ...typeStyle('code', f.meta.size), size: pt(small ? 8 : 9), lh: 1.2 };
    keys.forEach((k, i) => {
      if (!k) return;
      const kx = b.x + (i % 3) * (kw + g);
      const ky = top + Math.floor(i / 3) * (kh + g);
      p.rect({ x: kx, y: ky, w: kw, h: kh }, { stroke: COLORS.hair, w: pt(1), r: pt(3) });
      if (k === '\u232b') {
        const cx = kx + kw / 2;
        const cy = ky + kh / 2;
        p.line(cx - pt(4), cy, cx + pt(4), cy, COLORS.ink, pt(1));
        p.line(cx - pt(4), cy, cx - pt(1.5), cy - pt(2.5), COLORS.ink, pt(1));
        p.line(cx - pt(4), cy, cx - pt(1.5), cy + pt(2.5), COLORS.ink, pt(1));
      } else p.text(k, kx, ky + (kh - p.pen.lineHeight(st)) / 2, st, 'center', kw);
    });
  };
  const pin: Screen[] = [
    (p, b) => {
      const y = b.y + head(p, b, SCAN_COPY.boot.enterPin);
      dots(p, b.x + b.w / 2, y, 4);
      const lh = p.pen.lineHeight(link);
      keypad(p, b, y + pt(12), b.y + b.h - lh - pt(4));
      linkAt(p, SCAN_STAFF_COPY.notYou, b.x, b.y + b.h - lh, b.w);
    },
    (p, b) => {
      const y = b.y + head(p, b, SCAN_COPY.boot.whoIsScanning);
      person(p, b.x, y, b.w, DREW, false);
      person(p, b.x, y + pt(22), b.w, SAM, true);
      person(p, b.x, y + pt(44), b.w, TAYLOR, false);
      linkAt(p, SCAN_STAFF_COPY.usePin, b.x, y + pt(67), b.w);
    },
    (p, b, card) => {
      cameraScreen(p, card, accent, capsule(SAM, SCAN_STAFF_COPY.title));
      p.rect(
        { x: b.x - pt(4), y: b.y + b.h - pt(26), w: b.w + pt(8), h: pt(26) },
        { fill: CAMERA_WASH },
      );
      tapButton(p, b, SCAN_COPY.actions.startScanning);
    },
  ];
  const reset: Screen[] = [
    (p, b) => {
      const y = b.y + head(p, b, SCAN_STAFF_COPY.resetGet.replace(/^Get n/, 'N'));
      p.para(SCAN_STAFF_COPY.resetFirst, b.x, y, b.w, { ...meta, color: COLORS.ink }, 3);
      tapButton(p, b, SCAN_STAFF_COPY.resetGet);
    },
    (p, b) => {
      const y = b.y + head(p, b, SCAN_STAFF_COPY.resetShown) + pt(4);
      const g = pt(3);
      const bw = Math.min(pt(15), (b.w - 5 * g) / 6);
      const x0 = b.x + (b.w - 6 * bw - 5 * g) / 2;
      for (let i = 0; i < 6; i++)
        p.rect(
          { x: x0 + i * (bw + g), y, w: bw, h: bw * 1.2 },
          {
            stroke: COLORS.ink,
            w: pt(1),
            r: pt(3),
            hatch: { color: COLORS.hair, gap: pt(3), w: pt(0.75) },
          },
        );
      tapButton(p, b, SCAN_STAFF_COPY.resetReady);
    },
    (p, b) => {
      let y = b.y + head(p, b, SCAN_STAFF_COPY.resetTypeBack);
      dots(p, b.x + b.w / 2, y, 2);
      y += pt(14);
      const st = { ...title, size: pt(small ? 8.5 : 9.5) };
      const h = p.para(SCAN_STAFF_COPY.resetWrong, b.x + pt(7), y, b.w - pt(7), st, 2);
      p.rect({ x: b.x, y, w: pt(2.5), h }, { fill: VERDICT_COLORS.red });
      linkAt(p, SCAN_STAFF_COPY.resetShowAgain, b.x, y + h + pt(7), b.w);
    },
  ];
  const badge: Screen[] = [
    (p, b) => {
      const y = b.y + head(p, b, SCAN_BADGE_COPY.enterPin);
      dots(p, b.x + b.w / 2, y, 0);
      const s = chipSize(p, SCAN_BADGE_COPY.useBadge, btn);
      chip(p, SCAN_BADGE_COPY.useBadge, b.x + (b.w - s.w) / 2, y + pt(14), {
        ...btn,
        stroke: accent,
        w: pt(2),
      });
    },
    (p, _b, card) => {
      cameraScreen(p, card, accent, capsule(SCAN_BADGE_COPY.showBadge));
    },
    (p, b) => {
      const y = b.y + head(p, b, SCAN_BADGE_COPY.badgeRead);
      person(p, b.x, y, b.w, SAM.split(' ')[0] ?? SAM, true);
      p.text(`${ROLE_NAME.scanner} · ${ROLE_NAME.manager}`, b.x, y + pt(24), meta);
    },
    (p, b) => {
      const y = b.y + head(p, b, SCAN_BADGE_COPY.enterPin);
      dots(p, b.x + b.w / 2, y, 3);
    },
    (p, _b, card) => {
      cameraScreen(p, card, accent, capsule(SCAN_BADGE_COPY.signedIn));
    },
  ];
  return { pin, badge, reset, btn };
}

/** A row of numbered phone screens with captions; arrows between them when `arrows`. Moves the cursor; returns each caption's bottom. */
export function stepRow(
  f: Flow,
  draw: Screen[],
  caps: [string, string?][],
  cardW: number,
  cardH: number,
  arrows: boolean,
  labels?: string[],
): number[] {
  const accent = ruleColor(f.meta);
  const n = draw.length;
  const gap = (f.g.w - n * cardW) / (n - 1);
  const capT = { ...typeStyle('action', f.meta.size), lh: 1.2 };
  const capB = typeStyle('body', f.meta.size);
  const d = pt(18);
  const tw = cardW - d - pt(8);
  const capH = Math.max(
    ...caps.map(
      ([t, b]) => f.page.pen.paraHeight(t, tw, capT) + (b ? f.page.pen.paraHeight(b, tw, capB) : 0),
    ),
  );
  f.need(cardH + pt(10) + capH);
  const y = f.y;
  const num = { ...typeStyle('code', f.meta.size), size: pt(11), lh: 1.2 };
  const ends: number[] = [];
  draw.forEach((fn, i) => {
    const x = f.g.x + i * (cardW + gap);
    const card = { x, y, w: cardW, h: cardH };
    fn(f.page, screenCard(f.page, card), card);
    if (arrows && i < n - 1) {
      const mid = y + cardH * 0.5;
      const ax = x + cardW + gap / 2;
      arrow(f.page, ax - pt(9), mid, ax + pt(9), mid, COLORS.ink);
    }
    const [t, b] = caps[i] ?? [''];
    const cy = y + cardH + pt(10);
    stepDisc(f.page, x, cy, d, labels?.[i] ?? String(i + 1), accent, num);
    const h = f.page.para(t, x + d + pt(8), cy + pt(1), tw, capT);
    ends.push(cy + pt(1) + h + (b ? f.page.para(b, x + d + pt(8), cy + pt(1) + h, tw, capB) : 0));
  });
  f.y = y + cardH + pt(10) + capH + pt(8);
  return ends;
}
