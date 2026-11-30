/**
 * The scene a print or preview page draws through the SVG pen (01 2.5): the same layout the PDF
 * takes, with the same credential guard and Test-mode rules. A template without a spec design, or
 * a scene the engine cannot complete, returns nothing after a logged `PRINT_SPEC_FALLBACK`, and
 * the caller draws the existing page.
 */
import { composeSheet } from '../../../passkit/print/compose.ts';
import { layoutScene } from '../../../passkit/print/layout.ts';
import type { Scene } from '../../../passkit/print/scene.ts';
import { sheetApplies } from '../../../passkit/template/paper.ts';
import { sheetLayout } from '../../../passkit/template/paper-geometry.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { Pass } from '../passes/repo-map.ts';
import { readOrgTimeZone } from '../scan/repo-org-clock.ts';
import type { PrintPageModel } from './page.ts';
import type { SceneDrawing } from './pdf-scene-code.ts';
import { SPEC_FALLBACK, type SpecSheet, specDesignOf } from './pdf-spec.ts';
import { brandColours } from './pdf-spec-brand.ts';
import { specInput } from './pdf-spec-input.ts';
import { incompleteScene, unsupportedKey } from './pdf-spec-refuse.ts';
import { doorSecrets } from './pdf-spec-secrets.ts';

/** The sheet without its image bytes: the page loads images by URL, so only their presence counts. */
export type PageSheet = Omit<SpecSheet, 'images' | 'secrets' | 'brand'> & {
  files: { logo?: string; art?: string; photo?: boolean; print?: Record<string, string> };
};

const present = { id: 'url', bytes: new Uint8Array() };

export async function pageScene(
  ctx: ServiceContext,
  pass: Pass,
  sheet: PageSheet,
): Promise<Scene<SceneDrawing> | undefined> {
  const { design: paper, files, ...rest } = sheet;
  const spec = specDesignOf(paper);
  if (!spec) return undefined;
  const refuse = (reason: string, error?: unknown) => {
    ctx.log.warn('prints.page_spec_fallback', {
      code: SPEC_FALLBACK,
      reason,
      design: spec.id,
      passId: pass.id,
      orgId: pass.orgId,
      ...(error instanceof Error ? { errorClass: error.name } : {}),
    });
    return undefined;
  };
  const unsupported = unsupportedKey(paper, spec);
  if (unsupported) return refuse(unsupported);
  try {
    const brand = await brandColours(ctx, pass.orgId, paper, sheet.content.colors);
    const full: SpecSheet = {
      ...rest,
      design: paper,
      secrets: await doorSecrets(ctx, pass),
      ...(brand ? { brand } : {}),
      images: {
        ...(files.logo ? { logo: present } : {}),
        ...(files.art ? { art: present } : {}),
        ...(files.photo ? { photo: present } : {}),
        print: Object.fromEntries(Object.keys(files.print ?? {}).map((s) => [s, present])),
      },
    };
    const base = specInput(pass, full, spec, await readOrgTimeZone(ctx.env.DB, pass.orgId));
    const home = paper.sheet && sheetApplies(paper.size) ? paper.sheet : undefined;
    const input = home
      ? {
          ...base,
          faces:
            sheetLayout(paper.size, home).faces.length > 1 ? ('both' as const) : ('front' as const),
        }
      : base;
    const laid = layoutScene(input);
    const incomplete = incompleteScene(laid, spec, paper);
    if (incomplete) return refuse(incomplete);
    if (!home) return laid;
    return {
      ...laid,
      pages: [
        composeSheet({
          size: paper.size,
          sheet: home,
          faces: laid.pages,
          carrier: { brand: sheet.content.brand },
          credentials: input.credentials,
        }),
      ],
    };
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
    mode: model.mode,
    mark: model.mark,
    issued: { generation: model.generation, at: new Date(model.printedAt).toISOString() },
    files: model.files,
  });
}
