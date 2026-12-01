/** The scene of a print through the engine, shared by the PDF and the page: one layout, two pens. */
import { PRINT_DESIGNS } from '../../../generated/print-designs.ts';
import { composeSheet } from '../../../passkit/print/compose.ts';
import { hasFrame } from '../../../passkit/print/frames.ts';
import { layoutScene } from '../../../passkit/print/layout.ts';
import { resolveId } from '../../../passkit/print/registry.ts';
import type { Scene } from '../../../passkit/print/scene.ts';
import type { PrintDesign } from '../../../passkit/print/schema.ts';
import { type PaperDesign, sheetApplies } from '../../../passkit/template/paper.ts';
import { sheetLayout } from '../../../passkit/template/paper-geometry.ts';
import type { SceneDrawing } from './pdf-scene-code.ts';
import { type SpecPass, type SpecSheet, specInput } from './pdf-spec-input.ts';
import { incompleteScene, unsupportedKey } from './pdf-spec-refuse.ts';

/** The registry design the paper block names (by id or alias) and the size has a frame for. */
export function specDesignOf(
  paper: PaperDesign,
  designs: readonly PrintDesign[] = PRINT_DESIGNS,
): PrintDesign | undefined {
  const id = paper.design ? resolveId(paper.design, designs) : undefined;
  const found = id ? designs.find((d) => d.id === id) : undefined;
  return found && hasFrame(found, paper.size) ? found : undefined;
}

export type SpecScene = { scene: Scene<SceneDrawing> } | { refused: string };

/**
 * The scene of a print, or why the engine declines it. A home sheet places the faces it has boxes
 * for (a card's two, or the one a strip or a solo card has). Throws when the engine fails.
 */
export function specScene(
  pass: SpecPass,
  sheet: SpecSheet,
  spec: PrintDesign,
  zone: string,
): SpecScene {
  const { design: paper } = sheet;
  const unsupported = unsupportedKey(paper, spec);
  if (unsupported) return { refused: unsupported };
  const home = paper.sheet && sheetApplies(paper.size) ? paper.sheet : undefined;
  const base = specInput(pass, sheet, spec, zone);
  const input = home
    ? {
        ...base,
        faces:
          sheetLayout(paper.size, home).faces.length > 1 ? ('both' as const) : ('front' as const),
      }
    : base;
  const laid = layoutScene(input);
  const incomplete = incompleteScene(laid, spec, paper);
  if (incomplete) return { refused: incomplete };
  if (!home) return { scene: laid };
  return {
    scene: {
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
    },
  };
}
