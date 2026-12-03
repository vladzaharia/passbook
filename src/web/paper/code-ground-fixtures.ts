// Fixtures for the code `ground` proofs: a design with a paper base, a line field and one code.
import { checkDesign } from '../../passkit/print/check.ts';
import { DOT_MM, QR_QUIET } from '../../passkit/print/check-types.ts';
import { layoutScene } from '../../passkit/print/layout.ts';
import { sampleContent } from '../../passkit/print/sample-content.ts';
import type { Scene } from '../../passkit/print/scene.ts';
import {
  type PrintDesignInput,
  PrintDesignSchema,
  type PrintMotif,
  PrintMotifSchema,
} from '../../passkit/print/schema.ts';
import type { PaperSize } from '../../passkit/template/paper-sizes.ts';
import { toSvg } from '../../shared/pass-view/barcode-svg.ts';
import type { SceneDrawing } from '../../worker/modules/prints/pdf-scene-code.ts';
import { drawPaperCode, symbolOnly } from './drawing.ts';

export const WORST_CODE = 'PZZZZZZZZZZZZZZZZZZZZZZZZZZZ';
const GAP = 6;
const TILE = 0.7;
const FRAME = 100;

/** Three horizontal lines per tile; `width` is the stroke in frame units. */
const motif = (width: number, n = 3, filled = false): PrintMotif =>
  PrintMotifSchema.parse({
    id: 'lines',
    paths: [
      {
        ...(filled ? { fill: true } : {}),
        d:
          n === 3
            ? 'M0 20 H100 M0 50 H100 M0 80 H100'
            : Array.from({ length: n }, (_, i) => `M0 ${((i + 0.5) * 100) / n} H100`).join(' '),
        role: 'ink',
        ...(filled ? {} : { fill: false, stroke: width }),
      },
    ],
  });

export interface Setup {
  size: PaperSize;
  format: 'card-landscape' | 'half';
  dots: number;
  /** Fraction of the module the line is wide, and the pattern's ink. */
  line: number;
  opacity: number;
  ground?: 'none' | 'well' | 'plate';
  angle?: number;
  /** Pattern pitch in mm. */
  gap?: number;
  symbology?: 'qr' | 'code128';
  /** Leave the paper base fill out. */
  omitCover?: boolean;
  /** The org's own paper colour. */
  paper?: string;
  mode?: 'live' | 'test';
  /** How many lines the pattern has (three by default). */
  lines?: number;
  /** The pattern lies below the paper base instead of above it. */
  below?: boolean;
  /** Slot ids the org hides. */
  hide?: string[];
  /** A second pattern over the same field. */
  second?: boolean;
  /** The pattern is made of filled shapes, not lines. */
  filled?: boolean;
  /**
   * A paper fill that stops `margin` mm outside the code's box, instead of the face-wide base;
   * it may be rounded or stroked.
   */
  cover?: { margin: number; radius?: number; stroke?: { width: number; role: 'ink' | 'accent' } };
}

export function build(s: Setup) {
  const moduleMm = s.dots * DOT_MM;
  const gap = s.gap ?? GAP;
  const k = (gap * TILE) / FRAME;
  const stroke = (s.line * moduleMm) / k;
  const side = (25 + 2 * QR_QUIET) * moduleMm;
  const box = { r: 8, b: 8, w: Math.ceil(side) + 0.5, h: Math.ceil(side) + 0.5 };
  const m = s.cover?.margin ?? 0;
  const oneD = s.symbology === 'code128' && s.ground && s.ground !== 'plate';
  const all = [
    {
      id: 'base',
      type: 'fill',
      role: 'paper',
      z: -3,
      ...(s.cover
        ? {
            ...(s.cover.radius ? { radius: s.cover.radius } : {}),
            ...(s.cover.stroke ? { stroke: s.cover.stroke } : {}),
            box: { r: box.r - m, b: box.b - m, w: box.w + 2 * m, h: box.h + 2 * m },
          }
        : { bleed: true, box: { l: 0, t: 0, r: 0, b: 0 } }),
    },
    {
      id: 'field',
      type: 'motif',
      motif: 'lines',
      z: s.below ? -4 : -2,
      mono: 'stroke',
      repeat: { gap, angle: s.angle ?? 30, opacity: s.opacity },
      box: { l: 0, t: 0, r: 0, b: 0 },
    },
    ...(s.second
      ? [
          {
            id: 'field2',
            type: 'motif',
            motif: 'lines',
            z: -1,
            repeat: { gap, angle: 70, opacity: s.opacity },
            box: { l: 0, t: 0, r: 0, b: 0 },
          },
        ]
      : []),
    {
      id: 'code',
      type: 'code',
      symbology: oneD ? 'qr' : (s.symbology ?? 'qr'),
      dots: s.dots,
      ...(s.ground ? { ground: s.ground } : {}),
      box,
    },
  ];
  const slots = s.omitCover ? all.filter((x) => x.id !== 'base') : all;
  const terms = {
    id: 'terms',
    type: 'text',
    bind: { role: 'terms' },
    font: 'regular',
    size: [8, 7],
    colour: 'ink',
    box: { l: 4, t: 4, r: 4, h: 10 },
  };
  const formats =
    s.format === 'half'
      ? { half: { front: { slots } } }
      : { 'card-landscape': { front: { slots }, back: { slots: [terms] } } };
  const design = PrintDesignSchema.parse({
    id: 'ground-proof',
    name: 'Ground proof',
    fits: { kinds: ['admission'] },
    formats,
  } as PrintDesignInput);
  // The schema refuses a 1D symbology with a ground, so the rule's own guard is reached by patching.
  if (oneD)
    for (const f of Object.values(design.formats))
      for (const side of Object.values(f ?? {}))
        for (const slot of (side as { slots: { id: string; symbology?: string }[] }).slots ?? [])
          if (slot.id === 'code') slot.symbology = 'code128';
  return { design, lines: motif(stroke, s.lines, s.filled) };
}

export const issues = (s: Setup, registered = false) => {
  const { design, lines } = build(s);
  return checkDesign(design, {
    motifs: new Set(['lines']),
    parts: new Map(),
    motifData: new Map([['lines', lines]]),
    ...(registered ? { registered } : {}),
  }).filter((i) => i.code.startsWith('PRINT_CODE'));
};

export type Drawn = SceneDrawing;
export function sceneOf(s: Setup, ink: 'colour' | 'mono', value: string): Scene<Drawn> {
  const { design, lines } = build(s);
  return layoutScene<Drawn>({
    design,
    size: s.size,
    faces: 'front',
    content: sampleContent(),
    colours: {
      pass: { bg: '#1d3557', fg: '#ffffff', label: '#e63946' },
      ...(s.paper ? { custom: { paper: s.paper } } : {}),
    },
    mode: s.mode ?? 'live',
    ink,
    code: {
      value,
      draw: (sym) => {
        const d = drawPaperCode(toSvg, sym, value);
        if (!d) throw new Error('not drawable');
        return symbolOnly(d) as { drawing: Drawn; modules: number };
      },
    },
    issued: { n: 1, at: '2026-01-01T12:00:00Z', zone: 'America/Los_Angeles' },
    credentials: { printCode: value },
    motifs: new Map([['lines', lines]]),
    ...(s.hide ? { edits: new Map(s.hide.map((id) => [id, { hide: true as const }])) } : {}),
  });
}
