/**
 * The layout engine (01 2.5): a design, a pass's content and a size in, a Scene out. Pure: no clock,
 * no randomness, no I/O. The worker's PDF pen and the web's SVG pen both draw what this returns.
 */
import { stockClass } from './check-types.ts';
import { above, frameFor, type Placed, pageRect, placeSlots } from './frames.ts';
import { sceneSafe } from './guard-scene.ts';
<<<<<<< HEAD
import { drawChips } from './layout-chips.ts';
||||||| 36918b873
=======
import { drawBarcode } from './layout-barcode.ts';
>>>>>>> wp/4E-drawn-primitives
import { drawCode, drawTyped } from './layout-code.ts';
import { drawFacts } from './layout-facts.ts';
import { drawFold } from './layout-fold.ts';
import { drawCredit, drawMeta } from './layout-foot.ts';
<<<<<<< HEAD
import { drawGrid } from './layout-grid.ts';
import { drawList } from './layout-list.ts';
||||||| 36918b873
=======
import { drawGauge } from './layout-gauge.ts';
>>>>>>> wp/4E-drawn-primitives
import { drawArt, drawFill, drawLogo, drawPhoto } from './layout-media.ts';
<<<<<<< HEAD
import { drawPerf } from './layout-perf.ts';
import { drawRule } from './layout-rule.ts';
import { drawSeat } from './layout-seat.ts';
||||||| 36918b873
=======
import { drawMotif } from './layout-motif.ts';
>>>>>>> wp/4E-drawn-primitives
import { stackDraw } from './layout-stack.ts';
import { drawLines, drawText } from './layout-text.ts';
import type { Draw, Drawn, FaceCtx, LayoutInput } from './layout-types.ts';
import { derivePalette } from './palette.ts';
import type { Scene, SceneItem, ScenePage } from './scene.ts';
import type { Face } from './schema.ts';
import { formatOf, isCard } from './schema-base.ts';
import type { SlotType } from './schema-slots.ts';

export type { LayoutContent, LayoutInput } from './layout-types.ts';

/** Drawn by later packages (data, drawn primitives, back and sheet composition): nothing yet. */
const later: Draw = () => undefined;

/**
 * Every slot, stack members included, leaves through the scene guard: a slot whose drawn text names a
 * credential is blanked whole, so no drawer or new slot type can skip the guard.
 */
const drawSlot: Draw = (ctx, p) => {
  const drawn = DRAW[p.slot.type](ctx, p);
  if (!drawn || sceneSafe(drawn, p.slot.type, ctx.input.credentials)) return drawn;
  ctx.blank(p.slot.id);
  return undefined;
};

const DRAW: Record<SlotType, Draw> = {
  fill: drawFill,
  art: drawArt,
  logo: drawLogo,
  photo: drawPhoto,
  text: drawText,
  lines: drawLines,
  stack: stackDraw(drawSlot),
  code: drawCode,
  typed: drawTyped,
  credit: drawCredit,
  meta: drawMeta,
  facts: drawFacts,
  seat: drawSeat,
  list: drawList,
  grid: drawGrid,
  chips: drawChips,
  back: later,
  rule: drawRule,
  perf: drawPerf,
  fold: drawFold,
  buddy: later,
  motif: drawMotif,
  gauge: drawGauge,
  barcode: drawBarcode,
};

/** One slot's output on a face, for tests and the designer's hit boxes. */
export interface SlotOut {
  placed: Placed;
  drawn: Drawn;
}

export interface FaceOut<D = unknown> {
  face: Face;
  page: ScenePage<D>;
  slots: SlotOut[];
}

interface Faces<D> {
  faces: FaceOut<D>[];
  lossy: boolean;
  blanked: string[];
}

function facesToDraw(input: LayoutInput): { face: Face; twoSided: boolean }[] {
  if (!isCard(formatOf(input.size))) return [{ face: 'front', twoSided: false }];
  if (input.faces === 'front') {
    const solo = frameFor(input.design, input.size, 'solo') ? 'solo' : 'front';
    return [{ face: solo, twoSided: false }];
  }
  return (['front', 'back'] as const).map((face) => ({ face, twoSided: true }));
}

/** The chosen value of each design option, defaults filled in. */
function optionValues(input: LayoutInput): Record<string, string> {
  const out: Record<string, string> = {};
  for (const o of input.design.options ?? []) {
    const v = input.options?.[o.id];
    out[o.id] = v !== undefined && o.values.includes(v) ? v : o.default;
  }
  return out;
}

/** Every face laid out, with each slot's own output. */
export function layoutFaces<D>(raw: LayoutInput<D>): Faces<D> {
  const drawings = new Map<'qr' | 'code128', ReturnType<LayoutInput<D>['code']['draw']>>();
  const draw: LayoutInput<D>['code']['draw'] = (sym) => {
    const hit = drawings.get(sym) ?? raw.code.draw(sym);
    drawings.set(sym, hit);
    return hit;
  };
  const input: LayoutInput<D> = {
    ...raw,
    code: { ...raw.code, draw },
    credentials: { ...raw.credentials, printCode: raw.credentials.printCode ?? raw.code.value },
  };
  const format = formatOf(input.size);
  const stock = stockClass(format);
  const card = isCard(format);
  const mono = input.mode === 'mono';
  const palette = derivePalette(input.design, input.colours, input.mode);
  const options = optionValues(input);
  const page = pageRect(input.size);
  const blanked = new Set<string>();
  let lossy = false;
  const faces: FaceOut<D>[] = [];
  for (const { face, twoSided } of facesToDraw(input)) {
    const frame = frameFor(input.design, input.size, face);
    if (!frame) continue;
    const { placed } = placeSlots(frame, page, input.parts ?? new Map());
    const shown = placed.filter(
      (p) => !p.slot.when || p.slot.when.in.includes(options[p.slot.when.option] ?? ''),
    );
    const stacked = new Set(
      shown.flatMap((p) => (p.slot.type === 'stack' ? p.slot.items.map((i) => i.slot) : [])),
    );
    const ordered = shown
      .filter((p) => !stacked.has(p.slot.id))
      .sort((a, b) => (above(a, b) ? 1 : above(b, a) ? -1 : 0));
    const ctx: FaceCtx<D> = {
      input,
      palette,
      stock,
      card,
      mono,
      face,
      twoSided,
      page,
      options,
      slots: new Map(shown.map((p) => [p.slot.id, p])),
      blank: (id) => blanked.add(id),
      lossy: (flag) => {
        lossy ||= flag;
      },
    };
    const slots: SlotOut[] = [];
    const items: SceneItem[] = [];
    const top: SceneItem[] = [];
    for (const p of ordered) {
      const drawn = drawSlot(ctx as FaceCtx, p);
      if (!drawn) continue;
      slots.push({ placed: p, drawn });
      items.push(...drawn.items);
      if (drawn.top) top.push(...drawn.top);
    }
    faces.push({
      face,
      page: { wMm: page.w, hMm: page.h, face, items: [...items, ...top] as SceneItem<D>[] },
      slots,
    });
  }
  return { faces, lossy, blanked: [...blanked] };
}

/** The Scene for one print: card `both` is front then back; card `front` and paper are one page. */
export function layoutScene<D>(input: LayoutInput<D>): Scene<D> {
  const { faces, lossy, blanked } = layoutFaces(input);
  return {
    pages: faces.map((f) => f.page),
    lossy,
    ...(blanked.length ? { blanked } : {}),
  };
}
