import { SCAN_COPY } from '../../../shared/copy/scan.ts';
import { ASSURANCE_LEVEL_LABEL, SCAN_BADGE_COPY } from '../../../shared/copy/scan-badges.ts';
import { SCAN_STAFF_COPY } from '../../../shared/copy/scan-staff.ts';
import { COLORS } from './pdf-kit.ts';
import { MEET_COPY } from './staff-kit-practice-copy-meet.ts';
import { factsOf } from './staff-kit-practice-facts.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import { screens, stepRow } from './staff-kit-practice-meet-phones.ts';
import { ex, ruleHead } from './staff-kit-practice-meet-ui.ts';
import { TABLE_COPY, chip as titlePill } from './staff-kit-practice-table.ts';
import { arrow, chip, chipSize } from './staff-kit-shapes.ts';
import { pt, typeStyle, VERDICT_COLORS } from './staff-kit-tokens.ts';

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
