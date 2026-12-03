/** Slot primitives (01 2.6): the base set, the new types and their extensions. */
import { z } from 'zod';
import { MAX_REGION_GAP_MM, MIN_REGION_GAP_MM } from './blocks/regions.ts';
import { BlockKindName, BlockRegionName } from './blocks/schema.ts';
import {
  Binding,
  Box,
  Colour,
  CopyKey,
  Font,
  Id,
  Len,
  RoleName,
  Size,
  Step,
  When,
} from './schema-base.ts';

const head = {
  id: Id,
  /** Earlier ids of a renamed slot (`check-print-ids.ts`). */
  aliases: z.array(Id).optional(),
  /** Draw order: higher draws later; ties keep list order. */
  z: z.number().int().min(-10).max(10).optional(),
  when: When.optional(),
};
const base = { ...head, box: Box };

const Mm = z.number().positive().max(300);
const Unit = z.number().min(0).max(1);

/** `stroke` extension on `fill`; the mono outline uses the same path (01 2.8). */
const Stroke = z.strictObject({ width: Mm.max(3), role: Colour });

const StateStyle = z.strictObject({
  fill: Colour.optional(),
  stroke: Colour.optional(),
  mark: Colour.optional(),
});
/** `state` extension on `grid` and `chips`: each cell or chip takes a state from the role. */
export const State = z.strictObject({
  from: RoleName,
  styles: z
    .strictObject({
      off: StateStyle,
      on: StateStyle,
      filled: StateStyle,
      slashed: StateStyle,
      struck: StateStyle,
    })
    .partial()
    .refine((s) => Object.keys(s).length > 0, 'no styles'),
});

const Fill = z.strictObject({
  ...base,
  type: z.literal('fill'),
  role: Colour,
  radius: z.number().min(0).max(30).optional(),
  gradient: z.strictObject({ to: Colour, angle: z.number().min(0).max(360) }).optional(),
  stroke: Stroke.optional(),
  bleed: z.boolean().optional(),
});

const Art = z.strictObject({
  ...base,
  type: z.literal('art'),
  /** Template art slot; absent means the print art for the face. */
  slot: Id.optional(),
  focal: z.tuple([Unit, Unit]).optional(),
  opacity: Unit.optional(),
  protect: z.boolean().optional(),
  /** The motif slot drawn when there is no art: never a blank band (02 1.9). */
  fallback: Id.optional(),
  bleed: z.boolean().optional(),
});

const Logo = z.strictObject({
  ...base,
  type: z.literal('logo'),
  plate: z.enum(['paper', 'bg']).optional(),
});

const Photo = z.strictObject({
  ...base,
  type: z.literal('photo'),
  shape: z.union([z.enum(['rounded', 'circle', 'square']), z.strictObject({ option: Id })]),
});

const Text = z
  .strictObject({
    ...base,
    type: z.literal('text'),
    bind: Binding.optional(),
    label: CopyKey.optional(),
    /** The slot this text labels, such as `at-print` beside a snapshot grid. */
    for: Id.optional(),
    font: Font,
    size: Size,
    lines: z.number().int().min(1).max(12).optional(),
    case: z.enum(['upper', 'lower', 'none']).optional(),
    ls: z.number().min(-0.1).max(0.5).optional(),
    align: z.enum(['left', 'center', 'right']).optional(),
    valign: z.enum(['top', 'middle', 'bottom']).optional(),
    colour: Colour,
    rotate: z.union([z.literal(90), z.literal(270)]).optional(),
    maxChars: z.number().int().min(1).max(500).optional(),
  })
  .refine((t) => (t.bind === undefined) !== (t.label === undefined), 'bind or label');

const Stack = z.strictObject({
  ...base,
  type: z.literal('stack'),
  from: z.enum(['top', 'bottom']),
  gap: Mm.optional(),
  /** Slots in order; the highest `drop` goes first when they collide. */
  items: z.array(z.strictObject({ slot: Id, drop: z.number().int().min(0).max(9).optional() })),
});

const Facts = z.strictObject({
  ...base,
  type: z.literal('facts'),
  bind: Binding.optional(),
  max: z.number().int().min(1).max(8).optional(),
  columns: z.number().int().min(1).max(6).optional(),
  size: Step.optional(),
});

const Seat = z.strictObject({
  ...base,
  type: z.literal('seat'),
  parts: z.array(z.enum(['section', 'row', 'seat'])).min(1),
  size: Step.optional(),
});

const Cell = z.strictObject({
  key: Id,
  box: Box,
  font: Font.optional(),
  size: Step.optional(),
  colour: Colour.optional(),
  align: z.enum(['left', 'center', 'right']).optional(),
});
const List = z.strictObject({
  ...base,
  type: z.literal('list'),
  over: RoleName,
  rowH: Mm.max(60),
  row: z.array(Cell).min(1),
  max: z.number().int().min(1).max(40),
  more: z.boolean().optional(),
});

const Grid = z.strictObject({
  ...base,
  type: z.literal('grid'),
  cols: z.number().int().min(1).max(31),
  rows: z.number().int().min(1).max(24),
  gap: z.number().min(0).max(10).optional(),
  /** A motif drawn in each cell, tilted by `rotate` (Ten rings). */
  icon: z.strictObject({ motif: Id, rotate: z.number().min(-180).max(180).optional() }).optional(),
  state: State.optional(),
  /** `at-print` beside a snapshot state. */
  label: CopyKey.optional(),
});

const Chips = z.strictObject({
  ...base,
  type: z.literal('chips'),
  bind: Binding,
  max: z.number().int().min(1).max(31).optional(),
  size: Step.optional(),
  state: State.optional(),
  label: CopyKey.optional(),
});

const Code = z.strictObject({
  ...base,
  type: z.literal('code'),
  symbology: z.enum(['qr', 'code128']),
  /** Dots per module at 300 dpi; absent takes the stock's floor (02 1.4). */
  dots: z.number().int().min(3).max(40).optional(),
  /**
   * What lies under the light modules (02 1.4): `plate` a white tile (default), `well` the design's
   * own light fill, `none` the face itself. Only `plate` draws a tile; the others are QR only.
   */
  ground: z.enum(['plate', 'well', 'none']).optional(),
});

const Typed = z.strictObject({
  ...base,
  type: z.literal('typed'),
  lines: z.union([z.literal(1), z.literal(2)]),
  size: Step,
});

const Lines = z.strictObject({
  ...base,
  type: z.literal('lines'),
  bind: Binding.optional(),
  label: CopyKey.optional(),
  size: Step,
  max: z.number().int().min(1).max(20).optional(),
});

const Back = z.strictObject({
  ...base,
  type: z.literal('back'),
  max: z.number().int().min(1).max(6).optional(),
  size: Step.optional(),
});

const unique = (a: readonly unknown[] | undefined) => !a || new Set(a).size === a.length;
const Align = z.enum(['left', 'center', 'right']);

/**
 * The areas the org's blocks flow into (03 3.5): one or more boxes, filled in order. Sizes are scale
 * steps; the block list of the design lives in the frame's `baseline`. No `box`: `boxes` replace it.
 * No `when`: whether a region exists never depends on data. `align` and `columns` are per box.
 */
const Region = z
  .strictObject({
    ...head,
    type: z.literal('region'),
    region: BlockRegionName,
    boxes: z.array(Box).min(1).max(8),
    /** Body size in pt (a scale step); blocks step up to `max`, down to the stock floor. */
    base: Step,
    max: Step,
    align: z.array(Align).min(1).max(3).default(['left']),
    columns: z.number().int().min(1).max(2).optional(),
    /** Kinds this region takes; absent means every kind the stock permits (`allowedKinds`). */
    allow: z.array(BlockKindName).min(1).optional(),
    /** Capacity; absent means the cap (`blockCap`). */
    blocks: z.number().int().min(1).max(8).optional(),
    /** Space between blocks, mm (1.5 to 12). */
    gap: z.number().min(MIN_REGION_GAP_MM).max(MAX_REGION_GAP_MM).optional(),
    /** Where blocks that do not fit go; absent means the next step of the chain. */
    overflow: z.union([BlockRegionName, z.literal('drop')]).optional(),
    minW: z.number().positive().max(300).optional(),
    minH: z.number().positive().max(300).optional(),
  })
  .refine((r) => r.max >= r.base, 'max below base')
  .refine((r) => r.when === undefined, 'PRINT_REGION_WHEN: a region slot cannot have `when`')
  .refine((r) => unique(r.align) && unique(r.allow), 'duplicate align or allow');

const Dir = z.enum(['h', 'v']);
const Rule = z.strictObject({
  ...base,
  type: z.literal('rule'),
  role: Colour,
  weight: z.number().positive().max(5),
  dir: Dir,
});
const Perf = z.strictObject({ ...base, type: z.literal('perf'), dir: Dir, notch: z.boolean() });
const FoldMark = z.strictObject({ ...base, type: z.literal('fold'), dir: Dir });
const Credit = z.strictObject({ ...base, type: z.literal('credit'), size: Step });
const Meta = z.strictObject({ ...base, type: z.literal('meta'), size: Step });
const Buddy = z.strictObject({ ...base, type: z.literal('buddy'), pose: Id.optional() });

/** A motif id, or the template's `display.icon`. */
export const MotifRef = z.union([Id, z.literal('glyph:blueprint')]);
const Motif = z.strictObject({
  ...base,
  type: z.literal('motif'),
  motif: MotifRef,
  /** Selects path ids: a section or a gate. */
  highlight: Binding.optional(),
  repeat: z
    .strictObject({ gap: Len, angle: z.number().min(-90).max(90), opacity: Unit })
    .optional(),
  rotate: z.number().min(-180).max(180).optional(),
  mono: z.enum(['omit', 'stroke']).optional(),
  bleed: z.boolean().optional(),
  opacity: Unit.optional(),
});

const Gauge = z.strictObject({
  ...base,
  type: z.literal('gauge'),
  shape: z.enum(['ring', 'bar']),
  /** The fixed scale: a 12-hour dial or the days of a month. */
  scale: z.enum(['clock', 'month']),
  from: RoleName,
  to: RoleName,
  ticks: z.number().int().min(0).max(60).optional(),
  role: Colour,
  track: Colour.optional(),
  width: Mm.max(10).optional(),
});

/** A secondary code (`role: second`): a guarded binding, or a link on a QR only (01 4.3). */
const Barcode = z
  .strictObject({
    ...base,
    type: z.literal('barcode'),
    symbology: z.enum(['code39', 'code128', 'qr']),
    bind: Binding.optional(),
    link: z.enum(['org-site', 'claim']).optional(),
    dots: z.number().int().min(2).max(40).optional(),
  })
  .refine((b) => (b.bind === undefined) !== (b.link === undefined), 'bind or link')
  .refine((b) => b.link === undefined || b.symbology === 'qr', 'link needs qr');

export const Slot = z.discriminatedUnion('type', [
  Fill,
  Art,
  Logo,
  Photo,
  Text,
  Stack,
  Facts,
  Seat,
  List,
  Grid,
  Chips,
  Code,
  Typed,
  Lines,
  Back,
  Region,
  Rule,
  Perf,
  FoldMark,
  Credit,
  Meta,
  Buddy,
  Motif,
  Gauge,
  Barcode,
]);
export type Slot = z.infer<typeof Slot>;
export type SlotType = Slot['type'];
export type SlotOf<T extends SlotType> = Extract<Slot, { type: T }>;
