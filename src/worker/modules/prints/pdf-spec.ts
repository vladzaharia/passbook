/**
 * The per-pass PDF through the print engine (01 2.5): when the template's paper design names a
 * design of the registry, the scene is laid out once and drawn with the PDF pen. Any refusal
 * returns nothing, after a logged `PRINT_SPEC_FALLBACK`, and the caller draws the legacy way.
 */
import { PRINT_DESIGNS } from '../../../generated/print-designs.ts';
import { hasFrame } from '../../../passkit/print/frames.ts';
import { layoutScene } from '../../../passkit/print/layout.ts';
import type { LayoutInput } from '../../../passkit/print/layout-types.ts';
import { printContext, resolveId } from '../../../passkit/print/registry.ts';
import type { PrintDesign } from '../../../passkit/print/schema.ts';
import { formatOf, isCard } from '../../../passkit/print/schema-base.ts';
import { type PaperDesign, sheetApplies } from '../../../passkit/template/paper.ts';
import type { PaperContent } from '../../../passkit/template/paper-content.ts';
import type { BrandMark } from '../../../shared/contracts/orgs.ts';
import type { PrintFace, PrintTurn } from '../../../shared/contracts/prints.ts';
import { passbookCredit } from '../../../shared/copy/passbook-credit.ts';
import { toSvg } from '../../../shared/pass-view/barcode-svg.ts';
import { drawPaperCode } from '../../../web/paper/drawing.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { Pass } from '../passes/repo-map.ts';
import { pdfFingerprint } from './pdf-cache.ts';
import type { AssetSource } from './pdf-fonts.ts';
import { embedSceneImages } from './pdf-images-scene.ts';
import type { ImageSource } from './pdf-images-types.ts';
import { renderScene } from './pdf-scene.ts';
import type { SceneDrawing } from './pdf-scene-code.ts';

export const SPEC_FALLBACK = 'PRINT_SPEC_FALLBACK';

/** The registry design the paper block names (by id or alias) and the size has a frame for. */
export function specDesignOf(
  paper: PaperDesign,
  designs: readonly PrintDesign[] = PRINT_DESIGNS,
): PrintDesign | undefined {
  const id = paper.design ? resolveId(paper.design, designs) : undefined;
  const found = id ? designs.find((d) => d.id === id) : undefined;
  return found && hasFrame(found, paper.size) ? found : undefined;
}

/** A short hash of the resolved design: an edit to it is a new version for every cache. */
export const designVersion = async (design: PrintDesign): Promise<string> =>
  (await pdfFingerprint(design)).slice(0, 8);

/** The symbol alone: the engine places the quiet zone itself. */
function symbolOnly(d: NonNullable<ReturnType<typeof drawPaperCode>>): {
  drawing: SceneDrawing;
  modules: number;
} {
  const [vx = 0, vy = 0, , vh = 0] = d.viewBox.split(' ').map(Number);
  const pad = (d.whole - d.symbol) / 2;
  const viewBox =
    d.kind === 'qr'
      ? `${vx + pad} ${vy + pad} ${d.symbol} ${d.symbol}`
      : `${vx + pad} ${vy} ${d.symbol} ${vh}`;
  return { drawing: { viewBox, paths: d.paths }, modules: d.modules };
}

const plain = (v: unknown): string | readonly string[] | undefined =>
  typeof v === 'string' ||
  (Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'string'))
    ? (v as string | readonly string[])
    : undefined;

/** The engine reads values by role name and field key; the content keeps them by binding key. */
function layoutContent(c: PaperContent): LayoutInput['content'] {
  const roles: Record<string, string | readonly string[]> = {};
  const fields: Record<string, string | readonly string[]> = {};
  for (const [key, value] of Object.entries(c.bound ?? {})) {
    const v = plain(value);
    if (v === undefined) continue;
    if (key.startsWith('role:')) roles[key.slice(5)] = v;
    else if (key.startsWith('field:')) fields[key.slice(6)] = v;
  }
  return { roles, fields, brand: c.brand };
}

export interface SpecSheet {
  design: PaperDesign;
  content: PaperContent;
  code: string;
  mode?: 'live' | 'test';
  mark: BrandMark;
  issued?: { generation: number; at?: string };
  images: { logo?: ImageSource; art?: ImageSource; photo?: ImageSource };
}

/** What the engine lays out for one print. Throws when the code cannot be drawn. */
export function specInput(
  pass: Pass,
  sheet: SpecSheet,
  spec: PrintDesign,
  zone: string,
): LayoutInput<SceneDrawing> {
  const { design: paper, content: c, images } = sheet;
  const credit = passbookCredit(sheet.mark);
  const custom = typeof paper.palette === 'object' ? paper.palette : undefined;
  return {
    design: spec,
    size: paper.size,
    ...(paper.faces ? { faces: paper.faces } : {}),
    content: layoutContent(c),
    options: Object.fromEntries(paper.custom?.options ?? []),
    colours: { pass: c.colors, ...(custom ? { custom } : {}) },
    mode: c.ink === 'mono' ? 'mono' : 'colour',
    images: {
      ...(images.logo ? { logo: 'logo' } : {}),
      ...(images.photo ? { photo: 'photo' } : {}),
      ...(images.art ? { art: { [c.art ?? 'artwork']: 'art' } } : {}),
    },
    code: {
      value: sheet.code,
      draw: (symbology) => {
        const drawn = drawPaperCode(toSvg, symbology, sheet.code);
        if (!drawn) throw new Error(`The print code does not fit ${symbology}.`);
        return symbolOnly(drawn);
      },
    },
    ...(sheet.issued?.at
      ? { issued: { n: sheet.issued.generation, at: sheet.issued.at, zone } }
      : {}),
    ...(credit ? { credit: `${credit.lead} ${credit.name}`.trim() } : {}),
    // What the door and the links hold: the guard keeps all of it off the paper.
    credentials: {
      scanCode: pass.scanCode,
      serial: pass.serial,
      tokens: [pass.authToken, pass.downloadToken],
      capabilityUrls: [pass.webServiceUrl],
      printCode: sheet.code,
    },
    parts: printContext().parts,
  };
}

export interface SpecOptions {
  assets: AssetSource;
  zone: string;
  face: PrintFace;
  turn: PrintTurn;
}

/**
 * The PDF of a print through the engine, or null (logged) when the engine refuses it: the test
 * mark and the home sheet are not drawn by the engine yet, and a face the design lacks is no PDF.
 */
export async function renderSpecPdf(
  ctx: ServiceContext,
  pass: Pass,
  spec: PrintDesign,
  sheet: SpecSheet,
  options: SpecOptions,
): Promise<Uint8Array | null> {
  const refuse = (reason: string, error?: unknown) => {
    ctx.log.warn('prints.pdf_spec_fallback', {
      code: SPEC_FALLBACK,
      reason,
      design: spec.id,
      passId: pass.id,
      ...(error instanceof Error ? { error: error.message } : {}),
    });
    return null;
  };
  const { design: paper } = sheet;
  if (sheet.mode === 'test') return refuse('test-mark');
  if (paper.sheet && sheetApplies(paper.size)) return refuse('sheet');
  try {
    const scene = layoutScene(specInput(pass, sheet, spec, options.zone));
    const sources = new Map<string, ImageSource>();
    for (const [ref, src] of [
      ['logo', sheet.images.logo],
      ['photo', sheet.images.photo],
      ['art', sheet.images.art],
    ] as const)
      if (src) sources.set(ref, src);
    const mono = sheet.content.ink === 'mono';
    return await renderScene(scene, {
      assets: options.assets,
      face: options.face,
      turn: options.turn,
      mono,
      onLossy: () => ctx.log.warn('prints.pdf_lossy_text', { code: 'PRINT_PDF_TEXT_LOSSY' }),
      onMissingImage: (ref) =>
        ctx.log.warn('prints.pdf_image_missing', { code: 'PRINT_PDF_IMAGE_MISSING', ref }),
      pictures: (doc) =>
        embedSceneImages(doc, [scene], sources, {
          dpi: isCard(formatOf(paper.size)) ? 300 : 150,
          art: new Set(['art']),
          photos: new Set(['photo']),
          mono,
          onImageError: (_id, why) =>
            ctx.log.warn('prints.pdf_image_refused', {
              code: why === 'limit' ? 'PRINT_PDF_IMAGE_LIMIT' : 'PRINT_PDF_IMAGE_INVALID',
            }),
        }).pictureOf,
    });
  } catch (error) {
    return refuse('engine', error);
  }
}
