import { SCAN_COPY } from '../../../shared/copy/scan.ts';
import { ASSURANCE_LEVEL_LABEL, SCAN_BADGE_COPY } from '../../../shared/copy/scan-badges.ts';
import { SCAN_STAFF_COPY } from '../../../shared/copy/scan-staff.ts';
import { COLORS } from './pdf-kit.ts';
import { contentBottom } from './staff-kit-furniture.ts';
import { ruleColor } from './staff-kit-guide.ts';
import { MEET_COPY } from './staff-kit-practice-copy-meet.ts';
import { factsOf } from './staff-kit-practice-facts.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import { screens, stepRow } from './staff-kit-practice-meet-phones.ts';
import { ex, ruleHead } from './staff-kit-practice-meet-ui.ts';
import { TABLE_COPY, chip as titlePill } from './staff-kit-practice-table.ts';
import { type ChipStyle, chip, chipSize } from './staff-kit-shapes.ts';
import { pt, typeStyle, VERDICT_COLORS } from './staff-kit-tokens.ts';

/** Lines behind a red bar: what the scanner says when it refuses. Returns the height. */
function redBar(f: Flow, lines: string[], x: number, y: number, w: number, semi = false): number {
  const st = { ...typeStyle('body', f.meta.size), ...(semi ? { font: 'semibold' as const } : {}) };
  let cy = y;
  for (const l of lines) cy += f.page.para(l, x + pt(10), cy, w - pt(10), st);
  f.page.rect({ x, y, w: pt(3), h: cy - y }, { fill: VERDICT_COLORS.red });
  return cy - y;
}

/** Side-by-side refusal cards, red-stroked, one message each. Moves the cursor. */
function redCards(f: Flow, lines: string[]): void {
  const gap = pt(14);
  const w = (f.g.w - gap * (lines.length - 1)) / lines.length;
  const pad = pt(10);
  const st = { ...typeStyle('body', f.meta.size), font: 'semibold' as const };
  const h =
    Math.max(...lines.map((l) => f.page.pen.paraHeight(l, w - 2 * pad - pt(10), st))) + 2 * pad;
  f.need(h);
  lines.forEach((l, i) => {
    const x = f.g.x + i * (w + gap);
    f.page.rect({ x, y: f.y, w, h }, { stroke: VERDICT_COLORS.red, w: pt(1.25), r: pt(6) });
    redBar(f, [l], x + pad, f.y + pad, w - 2 * pad, true);
  });
  f.y += h + pt(12);
}

/** A chip right under the caption of step `i` in a row of three; the cursor clears it. */
function capChip(
  f: Flow,
  ends: number[],
  i: number,
  cardW: number,
  t: string,
  btn: ChipStyle,
): void {
  const gap = (f.g.w - 3 * cardW) / 2;
  const y = (ends[i] ?? f.y) + pt(3);
  const c = chip(f.page, t, f.g.x + i * (cardW + gap) + pt(26), y, btn);
  f.y = Math.max(f.y, y + c.h + pt(8));
}

/** One bordered rule: an icon, a bold lead, a muted line; an optional chip after the lead. */
function ruleCard(
  f: Flow,
  x: number,
  w: number,
  h: number,
  icon: string,
  lead: string,
  rest: string,
  tag?: { t: string; st: ChipStyle },
): void {
  const accent = ruleColor(f.meta);
  const pad = pt(12);
  const ic = pt(22);
  f.page.rect({ x, y: f.y, w, h }, { stroke: COLORS.ink, w: pt(1.25), r: pt(8) });
  f.page.icon(icon, x + pad, f.y + (h - ic) / 2, ic, accent);
  const tx = x + pad + ic + pt(12);
  const tw = x + w - pad - tx;
  const lead1 = {
    ...typeStyle('body', f.meta.size),
    font: 'semibold' as const,
    size: pt(12),
    lh: 1.2,
  };
  const muted = typeStyle('body', f.meta.size, COLORS.muted);
  const body = f.page.pen.lineHeight(lead1) + pt(3) + f.page.pen.paraHeight(rest, tw, muted);
  let y = f.y + (h - body) / 2;
  f.page.text(lead, tx, y, lead1);
  if (tag) {
    const c = chipSize(f.page, tag.t, tag.st);
    chip(
      f.page,
      tag.t,
      tx + f.page.pen.measure(lead, lead1) + pt(6),
      y + (f.page.pen.lineHeight(lead1) - c.h) / 2,
      tag.st,
    );
  }
  y += f.page.pen.lineHeight(lead1) + pt(3);
  f.page.para(rest, tx, y, tw, muted);
}

/** E. Signing in: the PIN in three screens, wrong PIN, a new PIN in three, BadgeIn, step-up, the rules. */
export function signInPage(f: Flow, input: PracticeInput): void {
  const facts = factsOf(input);
  const s = MEET_COPY.signIn;
  const sc = screens(f);
  const pinW = f.g.w * 0.235;
  const pinH = pinW * 1.0;
  f.start(s.title, true, MEET_COPY.part.meet);
  titlePill(f, `${MEET_COPY.rehearsal} · 1 ${TABLE_COPY.minutes}`);
  const body = typeStyle('body', f.meta.size);
  f.y = ruleHead(f, s.pin, f.g.x, f.y, f.g.w);
  f.need(pinH + pt(70));
  const e1 = stepRow(
    f,
    sc.pin,
    s.pinSteps.map(([t, b]) => [t, b]),
    pinW,
    pinH,
    true,
  );
  capChip(f, e1, 2, pinW, SCAN_COPY.actions.startScanning, sc.btn);

  f.y = ruleHead(f, s.wrong, f.g.x, f.y, f.g.w);
  redCards(f, [
    ex(SCAN_COPY.boot.wrongPin, { n: '3' }),
    ex(SCAN_COPY.boot.pinLocked, { wait: s.lockWait }),
  ]);

  f.y = ruleHead(f, s.newPin, f.g.x, f.y, f.g.w);
  f.need(pinH * 0.8 + pt(70));
  const e2 = stepRow(
    f,
    sc.reset,
    s.resetCaps.map(([t, b]) => [t, b]),
    pinW,
    pinH * 0.8,
    true,
    ['A', 'B', 'C'],
  );
  capChip(f, e2, 2, pinW, SCAN_STAFF_COPY.resetShowAgain, sc.btn);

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

  if (facts.stepUp) {
    f.y = ruleHead(f, s.more, f.g.x, f.y, f.g.w);
    f.y += f.page.para(s.moreLine, f.g.x, f.y, f.g.w, body) + pt(6);
    let x = f.g.x;
    let h = 0;
    for (const t of [
      ex(SCAN_BADGE_COPY.needsLevel, { level: ASSURANCE_LEVEL_LABEL.high }),
      SCAN_BADGE_COPY.stepUp,
    ]) {
      const c = chip(f.page, t, x, f.y, sc.btn);
      x += c.w + pt(8);
      h = c.h;
    }
    f.y += h + pt(5);
    f.y +=
      f.page.para(s.cant, f.g.x, f.y, f.g.w, typeStyle('body', f.meta.size, COLORS.muted)) + pt(14);
  }

  // The two rules sit at the foot of the page, side by side.
  const gap = pt(14);
  const cw = (f.g.w - gap) / 2;
  const ch = pt(58);
  f.need(ch);
  f.y = Math.max(f.y, contentBottom(f.g) - ch);
  ruleCard(f, f.g.x, cw, ch, 'shield-user', s.ruleOne[0], s.ruleOne[1]);
  ruleCard(f, f.g.x + cw + gap, cw, ch, 'log-out', s.ruleTwo, s.ruleNext, {
    t: SCAN_STAFF_COPY.signOut,
    st: sc.btn,
  });
  f.y += ch + pt(8);
}
