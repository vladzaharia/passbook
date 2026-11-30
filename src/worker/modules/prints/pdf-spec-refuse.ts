/** What the engine cannot draw: each is a refusal, so no setting is silently ignored. */
import { frameFor, pageRect, placeSlots } from '../../../passkit/print/frames.ts';
import { printContext } from '../../../passkit/print/registry.ts';
import type { Scene } from '../../../passkit/print/scene.ts';
import type { PrintDesign } from '../../../passkit/print/schema.ts';
import type { PaperDesign } from '../../../passkit/template/paper.ts';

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
    for (const p of placeSlots(frame, pageRect(paper.size), printContext().parts).placed) {
      const set = out.get(p.slot.id) ?? new Set<string>();
      set.add(p.slot.type);
      out.set(p.slot.id, set);
    }
  }
  return out;
}

/** A refusal for a scene that lacks a slot: no drawer yet, or the guard emptied a code. */
export function incompleteScene(
  scene: Scene,
  spec: PrintDesign,
  paper: PaperDesign,
): string | undefined {
  if (scene.undrawn?.length) return `undrawn:${scene.undrawn.join(',')}`;
  if (!scene.blanked?.length) return undefined;
  const types = typesById(spec, paper);
  const door = scene.blanked.some((id) => {
    const t = types.get(id);
    return !t || t.has('code') || t.has('typed');
  });
  return door ? 'blanked:code' : undefined;
}
