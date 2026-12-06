import { SCAN_COPY } from '../../../shared/copy/scan.ts';
import { SCAN_BADGE_COPY } from '../../../shared/copy/scan-badges.ts';
import { ROLE_NAME } from '../../../shared/copy/scan-practice.ts';
import { SCAN_STAFF_COPY } from '../../../shared/copy/scan-staff.ts';
import { PERSONAS } from '../../../shared/staff-training/personas.ts';
import { COLORS } from './pdf-kit.ts';
import { cameraScreen } from './staff-kit-camera.ts';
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
import { pt, typeStyle } from './staff-kit-tokens.ts';

type Box = { x: number; y: number; w: number; h: number };
/** One phone screen: `b` is the content box, `card` the whole phone. */
export type Screen = (p: KitPage, b: Box, card: Box) => void;
const SAM = PERSONAS.sam.name ?? '';
const DREW = PERSONAS.drew.name ?? '';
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
  const pin: Screen[] = [
    (p, b) => {
      const y = b.y + head(p, b, SCAN_COPY.boot.enterPin);
      dots(p, b.x + b.w / 2, y, 4);
      const link = {
        ...typeStyle('body', f.meta.size, accent),
        font: 'semibold' as const,
        size: pt(9.5),
      };
      p.text(SCAN_STAFF_COPY.notYou, b.x, y + pt(13), link, 'center', b.w);
    },
    (p, b) => {
      const y = b.y + head(p, b, SCAN_COPY.boot.whoIsScanning);
      person(p, b.x, y, b.w, DREW, false);
      person(p, b.x, y + pt(24), b.w, SAM, true);
    },
    (p, _b, card) => {
      cameraScreen(p, card, accent, capsule(SAM, SCAN_STAFF_COPY.title));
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
  return { pin, badge, btn };
}

/** A row of numbered phone screens with captions; arrows between them when `arrows`. Moves the cursor. */
export function stepRow(
  f: Flow,
  draw: Screen[],
  caps: [string, string?][],
  cardW: number,
  cardH: number,
  arrows: boolean,
): void {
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
    stepDisc(f.page, x, cy, d, String(i + 1), accent, num);
    const h = f.page.para(t, x + d + pt(8), cy + pt(1), tw, capT);
    if (b) f.page.para(b, x + d + pt(8), cy + pt(1) + h, tw, capB);
  });
  f.y = y + cardH + pt(10) + capH + pt(8);
}
