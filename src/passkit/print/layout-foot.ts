/** `meta` (print number and issue time) and `credit` (the plan's mark), in ink (02 1.6). */
import { PAPER_COPY, PRINT_LABELS } from '../../shared/copy/print.ts';
import { DEFAULT_TIME_ZONE } from '../../shared/time-zone.ts';
import { paperZoneInfo } from '../template/paper-format.ts';
import { TEXT_RANGE } from './check-types.ts';
import { copyOf, guarded, setText } from './layout-text.ts';
import type { Draw, FaceCtx } from './layout-types.ts';
import type { SlotOf } from './schema-slots.ts';

/** Strips shorter than this have no room for the meta line. */
const META_MIN_STRIP_MM = 60;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * `19 Nov 2026` and `2:02 pm` in the zone, from numeric parts and a fixed month table: ICU month names
 * differ between runtimes ("Sept"), and the worker and the web must place the same bytes.
 */
function stamp(iso: string, zone: string | undefined): { date: string; clock: string } | undefined {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return undefined;
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone ?? DEFAULT_TIME_ZONE,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(at);
  const n = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value ?? 0);
  const hour = n('hour') % 24;
  const minute = String(n('minute')).padStart(2, '0');
  return {
    date: `${n('day')} ${MONTHS[n('month') - 1] ?? ''} ${n('year')}`,
    clock: `${hour % 12 || 12}:${minute} ${hour < 12 ? 'am' : 'pm'}`,
  };
}

/** The meta line: the date alone on card; on paper the full stamp and the reprint note. */
export function metaText(ctx: FaceCtx): string | undefined {
  const issued = ctx.input.issued;
  if (!issued || ctx.face === 'solo') return undefined;
  if (ctx.stock === 'strip' && ctx.page.h < META_MIN_STRIP_MM) return undefined;
  const at = stamp(issued.at, issued.zone);
  if (!at) return undefined;
  if (ctx.card) return PAPER_COPY.issued(issued.n, at.date);
  // The zone abbreviation still comes from ICU (paperZoneInfo), as on every other paper time.
  const abbr = issued.zone ? paperZoneInfo(issued.zone, issued.at)?.abbr : undefined;
  const reprint = copyOf(ctx, 'reprint') ?? PRINT_LABELS.reprint;
  const when = `${at.date}, ${at.clock}${abbr ? ` ${abbr}` : ''}`;
  return `${PAPER_COPY.issued(issued.n, when)} · ${reprint}`;
}

const foot = (
  ctx: FaceCtx,
  id: string,
  rect: { x: number; y: number; w: number; h: number },
  text: string | undefined,
  size: number,
  align: 'left' | 'right',
) => {
  const value = guarded(ctx, id, text);
  if (!value) return undefined;
  const floor = Math.min(size, TEXT_RANGE[ctx.stock].min);
  const set = setText({
    key: 'regular',
    text: value,
    rect,
    size: [size, floor],
    lines: 1,
    align,
    valign: 'bottom',
    colour: () => ctx.palette.ink,
  });
  if (!set) return undefined;
  ctx.lossy(set.lossy);
  return { items: set.items, h: set.h };
};

export const drawMeta: Draw = (ctx, p) => {
  const s = p.slot as SlotOf<'meta'>;
  return foot(ctx, s.id, p.rect, metaText(ctx), s.size, 'left');
};

export const drawCredit: Draw = (ctx, p) => {
  const s = p.slot as SlotOf<'credit'>;
  return foot(ctx, s.id, p.rect, ctx.input.credit, s.size, 'right');
};
