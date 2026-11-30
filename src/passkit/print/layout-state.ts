/**
 * The `state` extension of `grid` and `chips` (01 2.6.1): each cell or chip takes a state from a role,
 * and the design's `styles` say how each state looks. Shared by both drawers.
 *
 * Where the states come from:
 * - `content.states[role]`: one token per cell, row-major (a schedule's 7 × 24 week, a day rail);
 * - a count role (`uses`, `stamps`, `balance`): the first number in its text marks that many cells.
 */
import type { Rect } from './box.ts';
import { copyOf, guarded, LABEL_GAP, setLabel } from './layout-text.ts';
import type { FaceCtx } from './layout-types.ts';
import { cardFill, INK } from './palette.ts';
import { roleKind } from './roles.ts';
import type { SceneItem } from './scene.ts';
import type { Colour } from './schema-base.ts';
import type { SlotOf } from './schema-slots.ts';

export const CELL_STATES = ['off', 'on', 'filled', 'slashed', 'struck'] as const;
export type CellState = (typeof CELL_STATES)[number];
type StateSpec = NonNullable<SlotOf<'grid'>['state']>;
export type StyleMap = StateSpec['styles'];
export interface CellStyle {
  fill?: Colour | undefined;
  stroke?: Colour | undefined;
  mark?: Colour | undefined;
}

/**
 * The slot's own `label` copy (the "at print" beside a snapshot count) above its body: the label's
 * items and the box left under it. A refused label blanks the slot (`blank: true`).
 */
export function heading(
  ctx: FaceCtx,
  s: { id: string; label?: string | undefined },
  rect: Rect,
): { items: SceneItem[]; rect: Rect; blank: boolean } {
  const label = copyOf(ctx, s.label);
  const text = guarded(ctx, s.id, label);
  if (label?.trim() && !text) return { items: [], rect, blank: true };
  const set = text ? setLabel(ctx, text, rect) : undefined;
  if (!set) return { items: [], rect, blank: false };
  const used = set.h + LABEL_GAP[ctx.stock];
  return {
    items: set.items,
    rect: { ...rect, y: rect.y + used, h: rect.h - used },
    blank: false,
  };
}

const isState = (t: string): t is CellState => (CELL_STATES as readonly string[]).includes(t);
const OUTLINE = 0.3;
const MARK = 0.35;

/** A 7 × 24 week of booleans as tokens, Monday first: `on` where the door is open. */
export const weekTokens = (week: readonly (readonly boolean[])[]): string[] =>
  week.flatMap((day) => day.map((open) => (open ? 'on' : 'off')));

/** A day rail: `on` for a day inside the validity window, `struck` for one outside it. */
export const dayTokens = (days: readonly { valid: boolean }[]): string[] =>
  days.map((d) => (d.valid ? 'on' : 'struck'));

const firstNumber = (v: string | readonly string[] | undefined): number | undefined => {
  const m = /\d+/.exec(typeof v === 'string' ? v : (v?.[0] ?? ''));
  return m ? Number(m[0]) : undefined;
};

/** The state of each of `n` cells. A role that gives nothing leaves every cell `off`. */
export function cellStates(ctx: FaceCtx, spec: StateSpec | undefined, n: number): CellState[] {
  if (!spec) return Array.from({ length: n }, () => 'on');
  const c = ctx.input.content;
  const tokens = Object.hasOwn(c.states ?? {}, spec.from) ? c.states?.[spec.from] : undefined;
  if (tokens)
    return Array.from({ length: n }, (_, i) =>
      isState(tokens[i] ?? '') ? (tokens[i] as CellState) : 'off',
    );
  const kind = roleKind(spec.from);
  const counted = kind === 'count' || kind === 'snapshot';
  const count =
    counted && Object.hasOwn(c.roles, spec.from) ? firstNumber(c.roles[spec.from]) : undefined;
  const used: CellState = spec.styles.filled ? 'filled' : 'slashed';
  return Array.from({ length: n }, (_, i) => (count !== undefined && i < count ? used : 'off'));
}

/**
 * A cell or chip in a state: its rect (when the style has a fill or an outline) and its mark, a
 * diagonal for `slashed` and a line through the middle for `struck`. A state the design left
 * unstyled draws nothing, except `slashed` and `struck`, whose mark falls back to ink.
 */
export function cellItems(
  ctx: FaceCtx,
  rect: Rect,
  state: CellState,
  styles: StyleMap | undefined,
  base?: CellStyle,
  radius?: number,
): SceneItem[] {
  const marked = state === 'slashed' || state === 'struck';
  const style: CellStyle | undefined = styles?.[state] ?? base ?? (marked ? {} : undefined);
  if (!style) return [];
  const items: SceneItem[] = [];
  if (style.fill || style.stroke) {
    items.push({
      type: 'rect',
      ...rect,
      fill: style.fill
        ? cardFill(ctx.palette[style.fill], ctx.card && !ctx.mono)
        : ctx.palette.paper,
      ...(radius ? { radius } : {}),
      ...(style.stroke ? { stroke: { width: OUTLINE, role: ctx.palette[style.stroke] } } : {}),
    });
  }
  if (style.mark || marked) {
    const color = style.mark ? ctx.palette[style.mark] : INK;
    const [x1, y1, x2, y2] =
      state === 'struck'
        ? [rect.x, rect.y + rect.h / 2, rect.x + rect.w, rect.y + rect.h / 2]
        : [rect.x, rect.y + rect.h, rect.x + rect.w, rect.y];
    items.push({ type: 'line', x1, y1, x2, y2, color, width: MARK });
  }
  return items;
}
