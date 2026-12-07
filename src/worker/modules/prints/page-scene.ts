/**
 * The scene a print or preview page draws through the SVG pen (01 2.5): the same layout the PDF
 * takes, with the same credential guard and Test-mode rules. A template without a spec design, or
 * a scene the engine cannot complete, returns nothing after a logged `PRINT_SPEC_FALLBACK`, and
 * the caller draws the existing page.
 */
import type { Scene } from '../../../passkit/print/scene.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { Pass } from '../passes/repo-map.ts';
import type { PrintPageModel } from './page.ts';
import type { SceneDrawing } from './pdf-scene-code.ts';
import { specDesignOf } from './pdf-spec-design.ts';
import type { SpecSheet } from './pdf-spec-input.ts';
import { sampleCodeRefusal } from './pdf-spec-sample.ts';
import { specScene } from './pdf-spec-scene.ts';
import { logSpecFallback, specSheetFor } from './pdf-spec-sheet.ts';

/** The sheet without its image bytes: the page loads images by URL, so only their presence counts. */
export type PageSheet = Omit<SpecSheet, 'images' | 'secrets' | 'brand' | 'orgSite'> & {
  files: { logo?: string; art?: string; photo?: boolean; print?: Record<string, string> };
  /** A template preview draws the sample code on purpose; a real print never may. */
  preview?: boolean;
};

const present = { id: 'url', bytes: new Uint8Array() };

export async function pageScene(
  ctx: ServiceContext,
  pass: Pass,
  sheet: PageSheet,
): Promise<Scene<SceneDrawing> | undefined> {
  const { files, preview, ...base } = sheet;
  const spec = specDesignOf(base.design);
  if (!spec) return undefined;
  const refuse = (reason: string, error?: unknown) => {
    logSpecFallback(ctx, 'prints.page_spec_fallback', pass, spec, reason, error);
    return undefined;
  };
  try {
    const { sheet: full, zone } = await specSheetFor(ctx, pass, base, {
      ...(files.logo ? { logo: present } : {}),
      ...(files.art ? { art: present } : {}),
      ...(files.photo ? { photo: present } : {}),
      print: Object.fromEntries(Object.keys(files.print ?? {}).map((s) => [s, present])),
    });
    const sample = preview ? undefined : sampleCodeRefusal(full);
    if (sample) return refuse(sample);
    const made = specScene(pass, full, spec, zone);
    return 'refused' in made ? refuse(made.refused) : made.scene;
  } catch (error) {
    return refuse('engine', error);
  }
}

/** The scene of a ready print page, drawn with the print's own number, time and code. */
export function printPageScene(
  ctx: ServiceContext,
  pass: Pass,
  model: PrintPageModel,
): Promise<Scene<SceneDrawing> | undefined> {
  if (model.state !== 'ready') return Promise.resolve(undefined);
  return pageScene(ctx, pass, {
    design: model.design,
    content: model.content,
    code: model.code,
    quad: model.quad ?? '',
    mode: model.mode,
    mark: model.mark,
    issued: { generation: model.generation, at: new Date(model.printedAt).toISOString() },
    files: { ...model.files, photo: Boolean(model.photo) },
  });
}
