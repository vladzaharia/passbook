import { SCAN_HANDHELD_COPY } from '../../../shared/copy/scan-handheld.ts';
import { OPERATOR_COPY } from '../../../shared/copy/scan-operator.ts';
import { COLORS } from './pdf-kit.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import { pt, typeStyle } from './staff-kit-tokens.ts';

const M = SCAN_HANDHELD_COPY.queue.method;

/** The Desk's inputs: Search and typed codes always; a reader, a camera or a linked Scanner only when set up. */
export const DESK_INPUTS = {
  label: 'Inputs',
  always: [
    ['search', OPERATOR_COPY.hints.search],
    ['rectangle-ellipsis', M.manual],
  ],
  optional: [
    ['scan-line', M.wedge],
    ['scan-qr-code', M.camera],
    ['smartphone', 'Linked Scanner'],
  ],
  ifSet: 'If this Desk has one',
  /** On the scan step: a Desk with no reader or camera types the code. */
  scanNote: 'No reader or camera? Type the code in Search.',
} as const;

const H = 6;

/** One line of key chips: the two inputs every Desk has, solid; the optional ones dashed after "If this Desk has one". */
export function deskInputs(f: Flow): void {
  const p = f.page;
  const st = { ...typeStyle('caption', f.meta.size), font: 'semibold' as const };
  const eb = { ...typeStyle('eyebrow'), color: COLORS.muted };
  const muted = { ...typeStyle('caption', f.meta.size), color: COLORS.muted };
  f.need(H + 3);
  const mid = f.y + H / 2;
  let x = f.g.x;
  p.text(DESK_INPUTS.label.toUpperCase(), x, mid - p.pen.lineHeight(eb) / 2, eb);
  x += p.pen.measure(DESK_INPUTS.label.toUpperCase(), eb) + 3;
  const chip = (icon: string, t: string, dash: boolean) => {
    const w = 3.4 + 1.4 + p.pen.measure(t, st) + 4;
    p.rect(
      { x, y: f.y, w, h: H },
      {
        stroke: COLORS.ink,
        w: pt(1),
        r: 1.2,
        ...(dash ? { dash: [pt(2.5), pt(1.5)] as [number, number] } : {}),
      },
    );
    p.icon(icon, x + 2, mid - 1.7, 3.4, COLORS.ink);
    p.text(t, x + 2 + 3.4 + 1.4, mid - p.pen.lineHeight(st) / 2, st);
    x += w + 2;
  };
  for (const [icon, t] of DESK_INPUTS.always) chip(icon, t, false);
  x += 3;
  p.text(DESK_INPUTS.ifSet, x, mid - p.pen.lineHeight(muted) / 2, muted);
  x += p.pen.measure(DESK_INPUTS.ifSet, muted) + 2.5;
  for (const [icon, t] of DESK_INPUTS.optional) chip(icon, t, true);
  f.y += H + 3;
}
