import { SCAN_IDENTIFY_COPY } from '../../../shared/copy/scan-identify.ts';
import { SCAN_TRAY_COPY } from '../../../shared/copy/scan-tray.ts';
import { PERSONAS } from '../../../shared/staff-training/personas.ts';
import { COLORS } from './pdf-kit.ts';
import { codeChip } from './staff-kit-draw-fb.ts';
import { phoneRow } from './staff-kit-fb-screens.ts';
import { approvedSheet, chooseSheet, dotsSheet, tagSheet } from './staff-kit-fb-sheet.ts';
import type { SRow } from './staff-kit-fb-steps.ts';
import { readableOn } from './staff-kit-furniture.ts';
import { ruleColor, tickBox } from './staff-kit-guide.ts';
import { codeAreaMm, codeOuter, type Flow, putCode } from './staff-kit-practice-flow.ts';
import { pt, typeStyle } from './staff-kit-tokens.ts';

const DISC = 6;
const manager = PERSONAS.sam.name ?? '';

/**
 * Step A of Approval practice as the mockup draws it: the step head, then the code beside the four
 * scanner screens of one approval (the ask, Manager, the PIN, approved).
 */
export function approvalStep(f: Flow, a: SRow): void {
  const pg = f.page;
  const s = f.meta.size;
  const act = typeStyle('action', s);
  const body = typeStyle('body', s);
  const cap = typeStyle('caption', s);
  const acc = ruleColor(f.meta);
  const area = codeAreaMm(s, f.g.page.w > 250);
  const c = a.codes[0];
  const outer = c ? codeOuter(c.drawing, area).outer : 0;
  const pw = Math.min(34, (f.g.w - outer - 8 - 3 * 7) / 4);
  const ph = pw * 1.6;
  const doH = a.doText ? pg.pen.wrap(a.doText, f.g.w - DISC - 2.2, body, 3).length * 5 : 0;
  f.need(DISC + 4 + doH + Math.max(ph + 12, outer + 8));
  const top = f.y;
  pg.rect({ x: f.g.x, y: top, w: DISC, h: DISC }, { fill: f.meta.accent, r: DISC / 2 });
  const ds = typeStyle('action', s, readableOn(f.meta.accent));
  pg.text(a.disc, f.g.x, top + (DISC - pg.pen.lineHeight(ds)) / 2, ds, 'center', DISC);
  const tx = f.g.x + DISC + 2.2;
  const ty = top + (DISC - pg.pen.lineHeight(act)) / 2;
  pg.text(a.title, tx, ty, act);
  const dx = tx + pg.pen.measure(a.title, act) + 5;
  const inline = !!a.doText && pg.pen.measure(a.doText, body) < f.g.x + f.g.w - 20 - dx;
  if (a.doText && inline) pg.text(a.doText, dx, top + (DISC - pg.pen.lineHeight(body)) / 2, body);
  if (a.tick) tickBox(pg, f.g.x + f.g.w - 16 + (16 - pt(10)) / 2, top + 0.5, acc);
  pg.line(f.g.x, top + DISC + 1.5, f.g.x + f.g.w, top + DISC + 1.5, acc, pt(1.5));
  let y = top + DISC + 3.5;
  if (a.doText && !inline) y += pg.para(a.doText, f.g.x, y, f.g.w, body, 3) + 2;
  let x = f.g.x;
  if (c) {
    const cy = f.codeY('L', y);
    putCode(pg, c.drawing, x, cy, area, f.meta.accent);
    const kw = codeChip(pg, c.key, x + 2, cy + outer + 1.5, acc);
    pg.text(c.name, x + 3.5 + kw, cy + outer + 1.5 + (4 - pg.pen.lineHeight(cap)) / 2, cap);
    f.noteCode('L', cy + outer);
    x += outer + 8;
  }
  const ok = a.tag ?? { head: '', sub: '', shape: 'triangle' as const };
  const approved = {
    head: SCAN_TRAY_COPY.pin.approvedBy.replace('{staff}', manager),
    short: SCAN_TRAY_COPY.pin.approvedBy.replace(/ by \{staff\}$/, ''),
  };
  const items = [
    { screen: tagSheet(ok, a.tone ?? 'yellow'), head: ok.head },
    { screen: chooseSheet(SCAN_IDENTIFY_COPY.mode.checkIn), head: SCAN_TRAY_COPY.pin.manager },
    { screen: dotsSheet(), head: SCAN_TRAY_COPY.pin.title },
    { screen: approvedSheet(approved.head), head: approved.short },
  ];
  const h = phoneRow(pg, x, y, f.g.x + f.g.w - x, f.meta.accent, items, {
    gap: 7,
    maxW: pw,
    h: ph,
  });
  f.y = Math.max(y + h, y + outer + 7) + 2;
  pg.line(f.g.x, f.y, f.g.x + f.g.w, f.y, COLORS.hair, pt(0.5));
  f.y += 3;
}
