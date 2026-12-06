import { SCAN_IDENTIFY_COPY } from '../../../shared/copy/scan-identify.ts';
import { SCAN_TRAY_COPY } from '../../../shared/copy/scan-tray.ts';
import type { RuleTone } from '../../../shared/staff-training/rule.ts';
import { COLORS } from './pdf-kit.ts';
import { aim, type Box, button, keypad, pinDots } from './staff-kit-draw-fb.ts';
import { GREENLIGHT } from './staff-kit-fb-greenlight.ts';
import type { Screen } from './staff-kit-fb-screens.ts';
import type { KitPage } from './staff-kit-model.ts';
import type { TagWords } from './staff-kit-practice-copy.ts';
import { verdictShape } from './staff-kit-tag.ts';
import { pt, TAG_BORDER, typeStyle, WHITE } from './staff-kit-tokens.ts';

/**
 * The scanner as it ships: the camera fills the screen, a bar at the foot holds the camera button,
 * the reader chip, the round Call manager button and the Check in / Look up toggle. A result is a
 * sheet joined to the top of the bar; the next scan replaces it.
 */

const cap = () => typeStyle('caption');
const capB = () => ({ ...typeStyle('caption'), font: 'semibold' as const });
const BAR = 6;

/** `st`, made smaller when `text` would run past `w` on one line. */
const shrinkTo = (page: KitPage, text: string, w: number, st: ReturnType<typeof cap>) => {
  const m = page.pen.measure(text, st);
  return m > w ? { ...st, size: (st.size * w) / m } : st;
};

function bar(page: KitPage, s: Box, accent: string): number {
  const y = s.y + s.h - BAR;
  page.rect({ x: s.x, y, w: s.w, h: BAR }, { fill: WHITE, stroke: COLORS.ink, w: pt(0.75), r: 1 });
  const d = 3.6;
  const cy = y + (BAR - d) / 2;
  page.rect({ x: s.x + 1.2, y: cy, w: d, h: d }, { stroke: COLORS.ink, w: pt(0.75), r: d / 2 });
  page.icon('scan-line', s.x + 1.7, cy + 0.5, d - 1, COLORS.ink);
  page.rect(
    { x: s.x + 2.4 + d, y: cy + 0.6, w: 3.4, h: d - 1.2 },
    { stroke: COLORS.ink, w: pt(0.5), r: 0.6 },
  );
  page.icon('radio', s.x + 2.8 + d, cy + 0.8, 2.4, COLORS.ink);
  const tw = Math.min(s.w - 4.6 - 2 * d - 3.4 - 1.4 - 1.2, 22);
  const tx = s.x + s.w - 1.2 - tw;
  page.rect({ x: tx - 1.4 - d, y: cy, w: d, h: d }, { fill: accent, r: d / 2 });
  page.icon('shield-check', tx - 1.4 - d + 0.6, cy + 0.6, d - 1.2, COLORS.white);
  const half = tw / 2;
  page.rect({ x: tx, y: cy, w: tw, h: d }, { stroke: COLORS.ink, w: pt(0.5), r: d / 2 });
  page.rect({ x: tx, y: cy, w: half, h: d }, { fill: COLORS.ink, r: d / 2 });
  const st = { ...typeStyle('caption'), size: pt(tw < 16 ? 4 : 5) };
  const ty = cy + (d - page.pen.lineHeight(st)) / 2;
  // Too narrow for the words: the toggle stays a shape rather than printing clipped words.
  const words = [SCAN_IDENTIFY_COPY.mode.checkIn, SCAN_IDENTIFY_COPY.mode.identify];
  if (Math.max(...words.map((w) => page.pen.measure(w, st))) > half - 0.8) return y;
  page.text(
    SCAN_IDENTIFY_COPY.mode.checkIn,
    tx,
    ty,
    { ...st, color: COLORS.white },
    'center',
    half,
  );
  page.text(SCAN_IDENTIFY_COPY.mode.identify, tx + half, ty, st, 'center', half);
  return y;
}

/** The new scanner with `sheet` drawn in a result sheet joined to the bar; `sheet` returns its height. */
export const sheetScreen =
  (sheetH: number, sheet?: (page: KitPage, b: Box, accent: string) => void): Screen =>
  (page, s, accent) => {
    page.rect(s, { fill: COLORS.wash, r: 1 });
    const top = bar(page, s, accent);
    const camH = top - s.y - (sheet ? sheetH : 0);
    aim(page, { x: s.x + s.w / 2 - 5, y: s.y + camH / 2 - 5, w: 10, h: 10 });
    if (!sheet) return;
    const b = { x: s.x, y: top - sheetH, w: s.w, h: sheetH + 0.6 };
    page.rect(b, { fill: WHITE, stroke: COLORS.ink, w: pt(0.75), r: 1.4 });
    sheet(page, { x: b.x + 1.2, y: b.y + 1.2, w: b.w - 2.4, h: sheetH - 2 }, accent);
  };

/** A verdict tag in the sheet: the head only, wrapped to the sheet. */
export const tagSheet = (t: TagWords, tone: RuleTone) =>
  sheetScreen(12, (page, b) => {
    const s = 4.2;
    const tw = b.w - s - 3.4;
    // A narrow phone shrinks the words rather than breaking one: no word is ever split.
    const words = t.head.split(/\s+/);
    const long = words.reduce(
      (a, w) => (page.pen.measure(w, capB()) > page.pen.measure(a, capB()) ? w : a),
      '',
    );
    const st = shrinkTo(page, long, tw, capB());
    const lines = page.pen.wrap(t.head, tw, st, 3);
    const h = Math.max(s + 2, lines.length * page.pen.lineHeight(st) + 1.6);
    page.rect(
      { ...b, h },
      {
        fill: WHITE,
        stroke: TAG_BORDER[tone],
        w: pt(0.75),
        r: 1.2,
        ...(tone === 'grey' ? { dash: [pt(3), pt(2)] as [number, number] } : {}),
      },
    );
    verdictShape(page, t.shape, tone, b.x + 1.2, b.y + (h - s) / 2, s);
    page.para(t.head, b.x + s + 2.2, b.y + 0.8, tw, st, 3);
  });

/** Get a Greenlight: what it is for, then Ask remotely or Enter PIN. */
export const chooseSheet = (action: string): Screen =>
  sheetScreen(24, (page, b, accent) => {
    page.text(GREENLIGHT.get, b.x, b.y, shrinkTo(page, GREENLIGHT.get, b.w, capB()));
    let y = b.y + page.pen.lineHeight(capB());
    y += page.para(SCAN_TRAY_COPY.pin.approves.replace('{action}', action), b.x, y, b.w, cap(), 2);
    y += 1.5;
    button(page, { x: b.x, y, w: b.w, h: 5 }, GREENLIGHT.pin, accent, { primary: true, tap: true });
    button(page, { x: b.x, y: y + 6.2, w: b.w, h: 5 }, GREENLIGHT.ask, accent);
  });

export const dotsSheet = (): Screen =>
  sheetScreen(34, (page, b) => {
    page.text(GREENLIGHT.pinTitle, b.x, b.y, capB(), 'center', b.w);
    pinDots(page, b.x + b.w / 2, b.y + 4.2, 6, 4);
    keypad(page, b.x + 1, b.y + 8, b.w - 2);
  });

/** The approval: the green tag names who approved. */
export const approvedSheet = (head: string): Screen =>
  tagSheet({ head, sub: '', shape: 'circle' }, 'green');
