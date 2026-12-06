// The engine side of tools/render-print-design.ts. Loaded through vite's module runner (it imports
// .tsx and `@/` paths), so nothing but that tool imports it.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PRINT_DESIGNS, PRINT_MOTIFS } from '../../src/generated/print-designs.ts';
import { WORST_ORG_SITE, worstContent } from '../../src/passkit/print/blocks/worst-case.ts';
import { DOT_MM } from '../../src/passkit/print/check-types.ts';
import { facesOf, frameFor, pageRect, placeSlots } from '../../src/passkit/print/frames.ts';
import { layoutScene } from '../../src/passkit/print/layout.ts';
import type { LayoutContent } from '../../src/passkit/print/layout-types.ts';
import { printContext, resolveId } from '../../src/passkit/print/registry.ts';
import {
  SAMPLE_CODE,
  SAMPLE_FIELD_KEYS,
  sampleContent,
} from '../../src/passkit/print/sample-content.ts';
import type { Scene, SceneItem } from '../../src/passkit/print/scene.ts';
import type { PrintDesign, PrintMotif } from '../../src/passkit/print/schema.ts';
import { formatOf, isCard } from '../../src/passkit/print/schema-base.ts';
import { drawPaperCode, symbolOnly } from '../../src/shared/paper-drawing.ts';
import { toSvg } from '../../src/shared/pass-view/barcode-svg.ts';
import { PRINT_FONT_CSS } from '../../src/web/paper/scene-fonts.ts';
import { SceneSvg } from '../../src/web/paper/scene-svg.tsx';
import { type Combo, type PageFace, type PageReport, pastEdge } from './render-print-design.ts';

export { PRINT_FONT_CSS, SAMPLE_CODE };

const MOTIFS: ReadonlyMap<string, PrintMotif> = new Map(
  PRINT_MOTIFS.flatMap((m) => [m.id, ...m.aliases].map((n) => [n, m as PrintMotif] as const)),
);

export function findDesign(id: string): PrintDesign {
  const design = PRINT_DESIGNS.find((d) => d.id === resolveId(id, PRINT_DESIGNS));
  if (!design) throw new Error(`no print design "${id}"`);
  return design;
}

export const designFaces = (design: PrintDesign): { size: string; face: PageFace }[] =>
  facesOf(design).map((f) => ({ size: f.size, face: f.face as PageFace }));

type Drawn = ReturnType<typeof symbolOnly>['drawing'];

/** SVG units per module of the sample code, to turn a viewBox width into modules. */
const sampleUnit = (): number => {
  const d = drawPaperCode(toSvg, 'qr', SAMPLE_CODE);
  if (!d) throw new Error('The sample code could not be drawn.');
  return d.symbol / d.modules;
};

/** The ground the design declares for the door code on one face (plate when it says nothing). */
export function declaredGround(
  design: PrintDesign,
  size: string,
  face: PageFace,
): 'plate' | 'well' | 'none' {
  const frame = frameFor(design, size as never, face);
  if (!frame) return 'plate';
  const { placed } = placeSlots(frame, pageRect(size as never), printContext().parts);
  for (const p of placed) if (p.slot.type === 'code') return p.slot.ground ?? 'plate';
  return 'plate';
}

/** The sample with a title that does not contain the org name, and no logo (the tool draws none). */
export function plainContent(stock: 'card' | 'paper' = 'card'): LayoutContent {
  const c = sampleContent(stock);
  return { ...c, roles: { ...c.roles, title: 'Night Two' } };
}

export function sceneFor(
  design: PrintDesign,
  c: Combo,
  accent: string | undefined,
  override: { holder?: string | undefined; type?: string | undefined } = {},
  withPhoto = false,
): Scene<Drawn> {
  const worst = c.content === 'worst';
  const stock = isCard(formatOf(c.size as never)) ? 'card' : 'paper';
  const base = worst
    ? worstContent(SAMPLE_FIELD_KEYS)
    : c.content === 'plain'
      ? plainContent(stock)
      : sampleContent(stock);
  const content = {
    ...base,
    roles: {
      ...base.roles,
      ...(override.holder ? { holder: override.holder } : {}),
      ...(override.type ? { type: override.type } : {}),
    },
  };
  return layoutScene<Drawn>({
    design,
    size: c.size as never,
    faces: c.run,
    content,
    colours: { pass: { bg: '#1d3557', fg: '#ffffff', label: accent ?? '#e63946' } },
    mode: 'live',
    ink: c.ink,
    ...(withPhoto ? { images: { photo: 'photo' } } : {}),
    code: {
      value: SAMPLE_CODE,
      draw: (sym) => {
        const d = drawPaperCode(toSvg, sym, SAMPLE_CODE);
        if (!d) throw new Error('The sample code could not be drawn.');
        return symbolOnly(d);
      },
    },
    ...(worst ? { links: { orgSite: WORST_ORG_SITE } } : {}),
    issued: { n: 1, at: '2026-01-01T12:00:00Z', zone: 'America/Los_Angeles' },
    credentials: { printCode: SAMPLE_CODE },
    motifs: MOTIFS,
    parts: printContext().parts,
  });
}

const flat = (items: readonly SceneItem<Drawn>[]): SceneItem<Drawn>[] =>
  items.flatMap((i) =>
    i.type === 'clip' || i.type === 'group' ? [i, ...flat(i.items as never)] : [i],
  );

/** The page as a standalone SVG, `fonts` being the @font-face CSS to embed. */
export function pageSvg(
  scene: Scene<Drawn>,
  page: number,
  label: string,
  fonts: string,
  photo?: string,
): string {
  const svg = renderToStaticMarkup(
    createElement(SceneSvg, {
      scene: scene as never,
      page,
      label,
      ...(photo ? { images: { photo } } : {}),
    }),
  );
  return svg
    .replace(/^<svg /, '<svg xmlns:xlink="http://www.w3.org/1999/xlink" ')
    .replace(/(<svg[^>]*>)/, `$1<style>${fonts}</style>`);
}

export const usedFaces = (scene: Scene<Drawn>, page: number): Set<string> =>
  new Set(
    flat(scene.pages[page]?.items ?? []).flatMap((i) =>
      i.type === 'text' ? i.runs.map((r) => r.face) : [],
    ),
  );

/** What the page measured, except the decode: code module and quiet zone, fit events, items past the edge. */
export function measure(scene: Scene<Drawn>, page: number, name: string): PageReport {
  const p = scene.pages[page];
  const items = flat(p?.items ?? []);
  const code = items.find((i) => i.type === 'code' && i.role === 'door');
  let dots: number | null = null;
  let quiet: number | null = null;
  if (code?.type === 'code') {
    // What the drawn symbol measures: box width over the viewBox width in modules.
    const vbW = Number((code.drawing as Drawn).viewBox.split(' ')[2]);
    dots = code.w / (vbW / sampleUnit()) / DOT_MM;
    const tile = items
      .filter(
        (i) =>
          i.type === 'rect' &&
          i.x <= code.x &&
          i.y <= code.y &&
          i.x + i.w >= code.x + code.w &&
          i.y + i.h >= code.y + code.h,
      )
      .sort((a, b) => (a as { w: number }).w - (b as { w: number }).w)[0];
    if (tile?.type === 'rect') quiet = (code.x - tile.x) / code.module;
  }
  const events = (scene.fit ?? []).filter((e) => e.face === p?.face);
  const clipped = p ? pastEdge(p.items, p.wMm, p.hMm) : [];
  if (code?.type === 'code' && dots !== null && Math.abs(dots - code.module / DOT_MM) > 0.01) {
    clipped.push(
      `code drawn at ${dots.toFixed(2)} dots, declared ${(code.module / DOT_MM).toFixed(2)}`,
    );
  }
  for (const e of events) if (e.event === 'overflow') clipped.push(`overflow ${e.block}`);
  return {
    name,
    decoded: null,
    hasCode: code !== undefined,
    dots,
    quiet,
    ground: code?.type === 'code' ? (code.clear ? 'well' : 'plate') : null,
    dropped: events.filter((e) => e.event === 'dropped').length,
    moved: events.filter((e) => e.event === 'moved').length,
    omitted: events.filter((e) => e.event === 'omitted').map((e) => e.block),
    clipped,
    changes: events
      .filter((e) => e.event === 'dropped' || e.event === 'moved' || e.block === 'typed')
      .map((e) =>
        e.block === 'typed'
          ? `~typed ${e.rows} rows`
          : `${e.event === 'dropped' ? '-' : '>'}${e.block}`,
      ),
  };
}
