import { SCAN_COPY } from '../../../shared/copy/scan.ts';
import { ASSURANCE_LEVEL_LABEL, SCAN_BADGE_COPY } from '../../../shared/copy/scan-badges.ts';
import { ROLE_NAME } from '../../../shared/copy/scan-practice.ts';
import { SCAN_STAFF_COPY } from '../../../shared/copy/scan-staff.ts';
import { PERSONAS } from '../../../shared/staff-training/personas.ts';
import { COLORS } from './pdf-kit.ts';
import { ruleColor } from './staff-kit-guide.ts';
import type { KitPage } from './staff-kit-model.ts';
import { MEET_COPY } from './staff-kit-practice-copy-meet.ts';
import { factsOf } from './staff-kit-practice-facts.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import { ex, ruleHead } from './staff-kit-practice-meet-ui.ts';
import { TABLE_COPY, chip as titlePill } from './staff-kit-practice-table.ts';
import {
  aimCorners,
  arrow,
  type ChipStyle,
  chip,
  chipSize,
  disc,
  hatched,
  screenCard,
  stepDisc,
} from './staff-kit-shapes.ts';
import { pt, typeStyle, VERDICT_COLORS } from './staff-kit-tokens.ts';

type Box = { x: number; y: number; w: number; h: number };
type Screen = (p: KitPage, b: Box) => void;
const SAM = PERSONAS.sam.name ?? '';
const DREW = PERSONAS.drew.name ?? '';
const initials = (n: string): string =>
  n
    .split(/\s+/)
    .map((w) => w[0] ?? '')
    .join('');

/** What the phone screens draw: a title, PIN dots, name rows, the camera's aim. */
function screens(f: Flow) {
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
  const aim = (p: KitPage, b: Box): void => {
    hatched(p, b, { gap: pt(5) });
    aimCorners(p, { x: b.x + pt(6), y: b.y + pt(4), w: b.w - pt(12), h: b.h - pt(8) }, accent);
  };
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
    (p, b) => {
      const y = b.y + head(p, b, SAM) - pt(3);
      p.text(SCAN_STAFF_COPY.title, b.x, y, meta);
      aim(p, { x: b.x, y: y + pt(15), w: b.w, h: b.y + b.h - y - pt(15) });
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
    (p, b) => {
      const y = b.y + head(p, b, SCAN_BADGE_COPY.showBadge);
      aim(p, { x: b.x, y, w: b.w, h: b.y + b.h - y });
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
    (p, b) => {
      const y = b.y + head(p, b, SCAN_BADGE_COPY.signedIn);
      aim(p, { x: b.x, y, w: b.w, h: b.y + b.h - y });
    },
  ];
  return { pin, badge, btn };
}

/** A row of numbered phone screens with captions; arrows between them when `arrows`. Moves the cursor. */
function stepRow(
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
    fn(f.page, screenCard(f.page, { x, y, w: cardW, h: cardH }));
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

/** Lines behind a red bar: what the scanner says when it refuses. Returns the height. */
function redBar(f: Flow, lines: string[], x: number, y: number, w: number, semi = false): number {
  const st = { ...typeStyle('body', f.meta.size), ...(semi ? { font: 'semibold' as const } : {}) };
  let cy = y;
  for (const l of lines) cy += f.page.para(l, x + pt(10), cy, w - pt(10), st);
  f.page.rect({ x, y, w: pt(3), h: cy - y }, { fill: VERDICT_COLORS.red });
  return cy - y;
}

/** E. Signing in: the PIN in three screens, BadgeIn in five, then wrong PIN, step-up and the rules. */
export function signInPage(f: Flow, input: PracticeInput): void {
  const facts = factsOf(input);
  const s = MEET_COPY.signIn;
  const sc = screens(f);
  const pinW = f.g.w * 0.27;
  const pinH = pinW * 0.68;
  f.join(s.title, MEET_COPY.part.meet, pinH + pt(78));
  titlePill(f, `${MEET_COPY.rehearsal} · 1 ${TABLE_COPY.minutes}`);
  const body = typeStyle('body', f.meta.size);
  const semi = { ...body, font: 'semibold' as const };
  f.y = ruleHead(f, s.pin, f.g.x, f.y, f.g.w);
  stepRow(
    f,
    sc.pin,
    s.pinSteps.map(([t, b]) => [t, b]),
    pinW,
    pinH,
    true,
  );
  // "Tap Start scanning" sits under the third caption.
  const tap = chipSize(f.page, SCAN_COPY.actions.startScanning, sc.btn);
  const x3 = f.g.x + f.g.w - pinW + pt(26);
  chip(f.page, SCAN_COPY.actions.startScanning, x3, f.y - pt(6), sc.btn);
  f.y += tap.h;

  if (facts.badge) {
    const bw = (f.g.w - 4 * pt(14)) / 5;
    f.y = ruleHead(f, s.badge, f.g.x, f.y, f.g.w);
    stepRow(
      f,
      sc.badge,
      [
        [SCAN_BADGE_COPY.useBadge],
        [SCAN_BADGE_COPY.showBadge, s.badgeNote],
        [SCAN_BADGE_COPY.badgeRead],
        [SCAN_BADGE_COPY.enterPin],
        [SCAN_BADGE_COPY.signedIn],
      ],
      bw,
      bw * 0.9,
      false,
    );
    const half = (f.g.w - pt(24)) / 2;
    f.need(pt(40));
    const h1 = redBar(
      f,
      [SCAN_BADGE_COPY.cantSignIn, SCAN_BADGE_COPY.codeExpired],
      f.g.x,
      f.y,
      half,
    );
    const h2 = redBar(
      f,
      [SCAN_BADGE_COPY.notBadge, SCAN_BADGE_COPY.codeUsed],
      f.g.x + half + pt(24),
      f.y,
      half,
    );
    f.y += Math.max(h1, h2) + pt(12);
  }

  // Lower half: wrong PIN at left; step-up and the rules at right.
  const colW = (f.g.w - pt(24)) / 2;
  const rx = f.g.x + colW + pt(24);
  f.need(pt(120));
  const top = f.y;
  let ly = ruleHead(f, s.wrong, f.g.x, top, colW);
  ly +=
    redBar(
      f,
      [ex(SCAN_COPY.boot.wrongPin, { n: '3' }), ex(SCAN_COPY.boot.pinLocked, { wait: s.lockWait })],
      f.g.x,
      ly,
      colW,
      true,
    ) + pt(6);
  ly += f.page.para(SCAN_STAFF_COPY.resetFirst, f.g.x, ly, colW, semi) + pt(6);
  const flow = (a: string, b: string, more: boolean): void => {
    const c = chip(f.page, a, f.g.x, ly, sc.btn);
    let x = f.g.x + c.w + pt(6);
    arrow(f.page, x, ly + c.h / 2, x + pt(14), ly + c.h / 2, COLORS.ink);
    x += pt(20);
    f.page.text(b, x, ly + (c.h - f.page.pen.lineHeight(semi)) / 2, semi);
    if (more) {
      const e = x + f.page.pen.measure(b, semi) + pt(6);
      arrow(f.page, e, ly + c.h / 2, e + pt(14), ly + c.h / 2, COLORS.ink);
    }
    ly += c.h + pt(6);
  };
  flow(SCAN_STAFF_COPY.resetGet, SCAN_STAFF_COPY.resetShown, true);
  flow(SCAN_STAFF_COPY.resetReady, SCAN_STAFF_COPY.resetTypeBack, false);

  let ry = top;
  if (facts.stepUp) {
    ry = ruleHead(f, s.more, rx, ry, colW);
    ry += f.page.para(s.moreLine, rx, ry, colW, body) + pt(6);
    for (const t of [
      ex(SCAN_BADGE_COPY.needsLevel, { level: ASSURANCE_LEVEL_LABEL.high }),
      SCAN_BADGE_COPY.stepUp,
    ])
      ry += chip(f.page, t, rx, ry, sc.btn).h + pt(5);
    ry += f.page.para(s.cant, rx, ry, colW, typeStyle('body', f.meta.size, COLORS.muted)) + pt(14);
  }
  ry = ruleHead(f, s.rules, rx, ry, colW);
  const r1 = `${s.ruleOne[0]} ${s.ruleOne[1]}`;
  ry += f.page.para(r1, rx, ry, colW, body) + pt(6);
  const so = chipSize(f.page, SCAN_STAFF_COPY.signOut, sc.btn);
  f.page.text(s.ruleTwo, rx, ry + (so.h - f.page.pen.lineHeight(body)) / 2, body);
  chip(
    f.page,
    SCAN_STAFF_COPY.signOut,
    rx + f.page.pen.measure(s.ruleTwo, body) + pt(6),
    ry,
    sc.btn,
  );
  ry += so.h;
  f.y = Math.max(ly, ry) + pt(8);
}
