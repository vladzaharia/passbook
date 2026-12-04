/** The `barcode` slot (01 2.6.2, 4.3): a secondary code, drawn as a `code` item with `role: second`. */

import { hasCapability } from '../../shared/capability-patterns.ts';
import { PRINT_CODE_PATTERN } from '../../shared/print-code.ts';
import { centred, type Rect } from './box.ts';
import { DOT_MM, QR_QUIET } from './check-types.ts';
import { guard } from './guard.ts';
import { boundValue } from './layout-text.ts';
import type { Draw, FaceCtx } from './layout-types.ts';
import { PAPER } from './palette.ts';
import type { SlotOf } from './schema-slots.ts';

/** Quiet zone of a linear symbol, in modules. */
const LINEAR_QUIET = 10;
/** Narrower than this, a module no longer scans. */
const MIN_DOTS = 2;

const snap = (mm: number) => Math.round(mm / DOT_MM) * DOT_MM;

/**
 * The org's public site: https, no credentials, query, fragment or capability path. Undefined when it
 * is anything else, so a link can never carry a secret or differ between prints.
 */
export function orgSiteLink(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return undefined;
  }
  const clean =
    u.protocol === 'https:' && !u.username && !u.password && !u.port && !u.search && !u.hash;
  return clean && !hasCapability(u.href) && !hasCapability(raw) ? u.href : undefined;
}

/** This print's claim link: `<origin>/a#<print code>`; the code rides in the fragment and nowhere else. */
export function claimLink(base: string | undefined, code: string): string | undefined {
  if (!base || !PRINT_CODE_PATTERN.test(code)) return undefined;
  try {
    const u = new URL(base);
    return u.protocol === 'https:' && !u.username && !u.password
      ? `${u.origin}/a#${code}`
      : undefined;
  } catch {
    return undefined;
  }
}

/** The value to encode, guarded; a refused value blanks the slot, an absent one draws nothing. */
function secondValue(ctx: FaceCtx, s: SlotOf<'barcode'>): string | undefined {
  const { credentials: creds, links } = ctx.input;
  let value: string | undefined;
  let place: 'text' | 'claim' = 'text';
  if (s.link === 'claim') {
    place = 'claim';
    value = claimLink(links?.claimBase, ctx.input.code.value);
  } else if (s.link === 'org-site') value = orgSiteLink(links?.orgSite);
  else {
    const bound = boundValue(ctx, s.bind);
    value = typeof bound === 'string' ? bound.trim() : undefined;
  }
  if (!value) {
    if (!s.link) return undefined;
    // An origin that was given but is unusable blanks the slot; one that is missing is undrawn.
    if (s.link === 'claim' ? links?.claimBase : links?.orgSite) ctx.blank(s.id);
    else ctx.undraw(`barcode:${s.link}`);
    return undefined;
  }
  const ok = guard(value, creds, place);
  if (ok === undefined) ctx.blank(s.id);
  return ok;
}

/** The tile and symbol rectangles for a symbol of `modules` in the box, on the 1/300 inch grid. */
function geometry(box: Rect, qr: boolean, modules: number, dots: number | undefined) {
  const quiet = qr ? QR_QUIET : LINEAR_QUIET;
  const whole = modules + 2 * quiet;
  const fit = Math.floor((qr ? Math.min(box.w, box.h) : box.w) / (whole * DOT_MM) + 1e-9);
  const n = dots ?? fit;
  if (n < MIN_DOTS || n * whole * DOT_MM > (qr ? Math.min(box.w, box.h) : box.w) + 1e-6)
    return undefined;
  const module = n * DOT_MM;
  const side = whole * module;
  const c = centred(box, side, qr ? side : box.h);
  const tile = { ...c, x: snap(c.x), y: qr ? snap(c.y) : c.y };
  const q = quiet * module;
  const symbol = qr
    ? { x: tile.x + q, y: tile.y + q, w: modules * module, h: modules * module }
    : { x: tile.x + q, y: tile.y, w: modules * module, h: tile.h };
  return { tile, symbol, module };
}

export const drawBarcode: Draw = (ctx, p) => {
  const s = p.slot as SlotOf<'barcode'>;
  const draw = ctx.input.second?.draw;
  if (!draw || ctx.face === 'solo') return undefined;
  const value = secondValue(ctx, s);
  if (value === undefined) return undefined;
  const hit = draw(s.symbology, s.symbology === 'code39' ? value.toUpperCase() : value);
  if (!hit) return undefined;
  const g = geometry(p.rect, s.symbology === 'qr', hit.modules, s.dots);
  if (!g) return undefined;
  return {
    items: [
      { type: 'rect', ...g.tile, fill: PAPER },
      { type: 'code', ...g.symbol, drawing: hit.drawing, module: g.module, role: 'second' },
    ],
    h: p.rect.h,
  };
};
