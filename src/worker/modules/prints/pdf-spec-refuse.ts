/** What the engine cannot draw: each is a refusal, so no setting is silently ignored. */
import { frameFor, layoutPage, placeSlots } from '../../../passkit/print/frames.ts';
import { printContext } from '../../../passkit/print/registry.ts';
import type { Scene, SceneItem } from '../../../passkit/print/scene.ts';
import type { PrintDesign } from '../../../passkit/print/schema.ts';
import { formatOf } from '../../../passkit/print/schema-base.ts';
import type { PaperDesign } from '../../../passkit/template/paper.ts';
import { DEMO_PRINT_CODE } from '../../../shared/print-code.ts';
import { PREVIEW_SCAN_CODE } from '../templates/build-check.ts';

/**
 * The first `paper` key the engine cannot take, as `unsupported:<key>`. Everything else the paper
 * block sets reaches the layout input; a punch hole is kept clear by the design's own frame, so a
 * design that does not keep one clear cannot honour it.
 */
export function unsupportedKey(paper: PaperDesign, spec: PrintDesign): string | undefined {
  if (!paper.punch) return undefined;
  const faces = ['front', 'back', 'solo'] as const;
  const clear = faces.some((f) => {
    const frame = frameFor(spec, paper.size, f);
    return frame && (frame.punch ?? spec.punch) === true;
  });
  return clear ? undefined : 'unsupported:punch';
}

/** Slot ids of the design, by type, over every face of the size. */
function typesById(spec: PrintDesign, paper: PaperDesign): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const face of ['front', 'back', 'solo'] as const) {
    const frame = frameFor(spec, paper.size, face);
    if (!frame) continue;
    for (const p of placeSlots(frame, layoutPage(paper.size), printContext().parts).placed) {
      const set = out.get(p.slot.id) ?? new Set<string>();
      set.add(p.slot.type);
      out.set(p.slot.id, set);
    }
  }
  return out;
}

const doorCodes = (items: readonly SceneItem[]): number =>
  items.reduce(
    (n, i) =>
      n + (i.type === 'code' ? (i.role === 'door' ? 1 : 0) : 'items' in i ? doorCodes(i.items) : 0),
    0,
  );

/** A ticket needs its door code: the door face holds exactly one, whatever the design's options did. */
function lacksDoorCode(scene: Scene, spec: PrintDesign, paper: PaperDesign): boolean {
  const twoSided = scene.pages.length > 1;
  const codeFace = spec.formats[formatOf(paper.size)]?.codeFace ?? 'front';
  const page = twoSided ? scene.pages.find((p) => p.face === codeFace) : scene.pages[0];
  return !page || doorCodes(page.items) !== 1;
}

/** A refusal for a scene that lacks a slot: no drawer yet, the guard emptied a code, or no door code. */
export function incompleteScene(
  scene: Scene,
  spec: PrintDesign,
  paper: PaperDesign,
): string | undefined {
  if (scene.undrawn?.length) return `undrawn:${scene.undrawn.join(',')}`;
  if (scene.blanked?.length) {
    const types = typesById(spec, paper);
    const door = scene.blanked.some((id) => {
      const t = types.get(id);
      return !t || t.has('code') || t.has('typed');
    });
    if (door) return 'blanked:code';
  }
  return lacksDoorCode(scene, spec, paper) ? 'nocode' : undefined;
}

const SAMPLE_CODES: ReadonlySet<string> = new Set([DEMO_PRINT_CODE, PREVIEW_SCAN_CODE]);

/** A real pass never prints a sample code: a preview or demo code on a real sheet would not open its door. */
export function sampleCodeRefusal(
  pass: { scanCode: string | null },
  code: string,
): string | undefined {
  return SAMPLE_CODES.has(code) || (pass.scanCode !== null && SAMPLE_CODES.has(pass.scanCode))
    ? 'sample:code'
    : undefined;
}
