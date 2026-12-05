/**
 * The layout engine (01 2.5): a design, a pass's content and a size in, a Scene out. Pure: no clock,
 * no randomness, no I/O. The worker's PDF pen and the web's SVG pen both draw what this returns.
 */
import { BLOCK_REGIONS } from './blocks/schema.ts';
import type { FitEvent } from './blocks/types.ts';
import type { Rect } from './box.ts';
import { stockClass } from './check-types.ts';
import { above, frameFor, layoutPage, type Placed, placeSlots } from './frames.ts';
import { sceneSafe } from './guard-scene.ts';
import { drawBack } from './layout-back.ts';
import { drawBarcode } from './layout-barcode.ts';
import { drawBuddy } from './layout-buddy.ts';
import { drawChips } from './layout-chips.ts';
import { textBoxes } from './layout-clear.ts';
import { drawCode, drawTyped, groundTile } from './layout-code.ts';
import { drawCredit } from './layout-credit.ts';
import { applyEdits, editLabels } from './layout-edits.ts';
import { drawFacts } from './layout-facts.ts';
import { drawFold } from './layout-fold.ts';
import { drawMeta } from './layout-foot.ts';
import { drawGauge } from './layout-gauge.ts';
import { drawGrid } from './layout-grid.ts';
import { drawList } from './layout-list.ts';
import { testWatermark } from './layout-mark.ts';
import { drawArt, drawFill, drawLogo, drawPhoto } from './layout-media.ts';
import { around, drawMotif } from './layout-motif.ts';
import { drawPerf } from './layout-perf.ts';
import { drawRegion } from './layout-region.ts';
import { drawRule } from './layout-rule.ts';
import { drawSeat } from './layout-seat.ts';
import { stackDraw } from './layout-stack.ts';
import { drawLines, drawText } from './layout-text.ts';
import type { Draw, Drawn, FaceCtx, LayoutInput } from './layout-types.ts';
import { derivePalette } from './palette.ts';
import { declarationsOf, resolveRegion } from './region-decl.ts';
import type { Scene, SceneItem, ScenePage } from './scene.ts';
import type { Face } from './schema.ts';
import { formatOf, isCard } from './schema-base.ts';
import type { SlotType } from './schema-slots.ts';

export type { LayoutContent, LayoutInput } from './layout-types.ts';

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

/** A slot type with no drawer yet; the scene reports it as undrawn so a caller can refuse. */
const later: Draw = () => undefined;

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
  back: drawBack,
  region: drawRegion,
  rule: drawRule,
  perf: drawPerf,
  fold: drawFold,
  buddy: drawBuddy,
  motif: drawMotif,
  gauge: drawGauge,
  barcode: drawBarcode,
};

/** One slot's output on a face, for tests and the designer's hit boxes. */
export interface SlotOut {
  placed: Placed;
  drawn: Drawn;
  /** A region slot: the block ids it drew, each with its box in page mm (before any turn). */
  blocks: { id: string; rect: Rect }[];
}

/** A drawn block's box on its scene page, in the page's own millimetres (a turned sheet included). */
export interface BlockBox {
  id: string;
  slot: string;
  rect: Rect;
}

export interface FaceOut<D = unknown> {
  face: Face;
  page: ScenePage<D>;
  slots: SlotOut[];
  /** Every drawn block of the face with its box on `page`. Extra output: no pen reads it. */
  blocks: BlockBox[];
}

export interface Faces<D> {
  faces: FaceOut<D>[];
  lossy: boolean;
  blanked: string[];
  undrawn: string[];
  fit: FitEvent[];
  groundFallback: { slot: string; reasons: string[] }[];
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
    labels: { ...raw.labels, ...editLabels(raw.edits) },
  };
  const format = formatOf(input.size);
  const stock = stockClass(format);
  const card = isCard(format);
  const mono = input.ink === 'mono';
  const palette = derivePalette(input.design, input.colours, input.ink);
  const options = optionValues(input);
  // Frames are portrait pages. Ledger is Tabloid turned: its faces lay out on the Tabloid page and
  // are turned a quarter onto the landscape sheet, not stretched across it.
  const turn = input.size === 'ledger';
  const page = layoutPage(input.size);
  const blanked = new Set<string>();
  const undrawn = new Set<string>();
  const fit: FitEvent[] = [];
  const groundFallback: { slot: string; reasons: string[] }[] = [];
  let lossy = false;
  const faces: FaceOut<D>[] = [];
  const mapped = new Set<string>();
  for (const { face, twoSided } of facesToDraw(input)) {
    const frame = frameFor(input.design, input.size, face);
    if (!frame) continue;
    const placed = applyEdits(
      placeSlots(frame, page, input.parts ?? new Map(), mono ? 'mono' : 'colour').placed,
      input.edits,
    );
    const shown = placed.filter(
      (p) => !p.slot.when || p.slot.when.in.includes(options[p.slot.when.option] ?? ''),
    );
    for (const p of shown) if (DRAW[p.slot.type] === later) undrawn.add(p.slot.type);
    const decl = declarationsOf(shown, frame);
    for (const r of BLOCK_REGIONS) if (resolveRegion(decl.byRegion, r).ok) mapped.add(r);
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
      ...(frame.baseline ? { baseline: frame.baseline } : {}),
      ...(frame.regions ? { regions: frame.regions } : {}),
      ...(frame.omitTo ? { omitTo: frame.omitTo } : {}),
      slots: new Map(shown.map((p) => [p.slot.id, p])),
      blank: (id) => blanked.add(id),
      undraw: (what) => undrawn.add(what),
      fit: (e) => fit.push(e),
      fallback: (slot, reasons) => {
        if (!groundFallback.some((g) => g.slot === slot)) groundFallback.push({ slot, reasons });
      },
      lossy: (flag) => {
        lossy ||= flag;
      },
    };
    const slots: SlotOut[] = [];
    const items: SceneItem[] = [];
    const top: SceneItem[] = [];
    const afters: NonNullable<Drawn['after']>[] = [];
    for (const p of ordered) {
      const drawn = drawSlot(ctx as FaceCtx, p);
      if (!drawn) continue;
      if (drawn.after) afters.push(drawn.after);
      slots.push({ placed: p, drawn, blocks: drawn.blocks ?? [] });
      items.push(...drawn.items);
      if (drawn.top) top.push(...drawn.top);
    }
    if (afters.length) {
      const texts = textBoxes([...items, ...top]);
      for (const f of afters) f(texts);
    }
    // Nothing but the declared ground may sit under a code's tile: the watermark leaves it free.
    const tile = input.mode === 'test' ? groundTile(ctx as FaceCtx) : undefined;
    const mark = input.mode === 'test' ? testWatermark(page, mono) : [];
    const drawn = [...items, ...(tile ? around(page, tile, mark) : mark), ...top] as SceneItem<D>[];
    faces.push({
      face,
      page: {
        wMm: turn ? page.h : page.w,
        hMm: turn ? page.w : page.h,
        face,
        items: turn ? [{ type: 'group', x: page.h, y: 0, rotate: 90, items: drawn }] : drawn,
      },
      slots,
      blocks: slots.flatMap((o) =>
        o.blocks.map((b) => ({
          id: b.id,
          slot: o.placed.slot.id,
          // The turned sheet carries its items in a group rotated a quarter about the page's top right.
          rect: turn
            ? { x: page.h - b.rect.y - b.rect.h, y: b.rect.x, w: b.rect.h, h: b.rect.w }
            : b.rect,
        })),
      ),
    });
  }
  // A saved list for a region the frames do not map is not drawn; say so.
  for (const region of BLOCK_REGIONS) {
    const list = input.blocks?.[region];
    if (list && list.length > 0 && !mapped.has(region) && faces[0])
      fit.push({
        slot: '',
        block: '',
        event: 'unmapped',
        face: faces[0].face,
        size: input.size,
        region,
      });
  }
  return { faces, lossy, blanked: [...blanked], undrawn: [...undrawn], fit, groundFallback };
}

/** The Scene for one print: card `both` is front then back; card `front` and paper are one page. */
export function layoutScene<D>(input: LayoutInput<D>): Scene<D> {
  return sceneOf(layoutFaces(input));
}

/** The Scene of faces already laid out, for a caller that also wants their block boxes. */
export function sceneOf<D>({
  faces,
  lossy,
  blanked,
  undrawn,
  fit,
  groundFallback,
}: Faces<D>): Scene<D> {
  return {
    pages: faces.map((f) => f.page),
    lossy,
    ...(blanked.length ? { blanked } : {}),
    ...(undrawn.length ? { undrawn } : {}),
    ...(fit.length ? { fit } : {}),
    ...(groundFallback.length ? { groundFallback } : {}),
  };
}
