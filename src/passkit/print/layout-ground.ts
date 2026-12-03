/** The draw-time half of the ground rule: the facts of a laid-out face, fed to `groundProblems`. */

import { lightness } from '../template/paper-ink.ts';
import { inset, lenMm, type Rect } from './box.ts';
import { patternLoad } from './check-ground.ts';
import { DOT_MM } from './check-types.ts';
import type { Placed } from './frames.ts';
import {
  fillFact,
  fillLight,
  GROUND_MONO_OUTLINE_MM,
  GROUND_NONE_PROVEN,
  groundProblems,
  type MotifFact,
  motifLight,
  reaches,
} from './ground-rule.ts';
import type { FaceCtx } from './layout-types.ts';
import type { SlotOf } from './schema-slots.ts';

/** Why the ground of this code cannot be drawn on the laid-out face; empty when it can. */
export function groundIssuesAt(ctx: FaceCtx, code: Placed, tile: Rect, module: number): string[] {
  const s = code.slot as SlotOf<'code'>;
  if (!s.ground || s.ground === 'plate') return [];
  const unproven = s.ground === 'none' && !GROUND_NONE_PROVEN;
  const held = inset(tile, -GROUND_MONO_OUTLINE_MM);
  const { palette } = ctx;
  const under = [...ctx.slots.values()].filter((p) => p !== code && reaches(p.slot, p.rect, tile));
  const fills = under.flatMap((p) => {
    const f = p.slot;
    if (f.type !== 'fill') return [];
    return [fillFact(f, p.rect, tile, held, fillLight(f, palette))];
  });
  const motifs: MotifFact[] = [];
  const others: string[] = [];
  for (const p of under) {
    const m = p.slot;
    if (m.type === 'fill') continue;
    if (m.type !== 'motif') {
      others.push(`${m.id} (${m.type})`);
      continue;
    }
    const data = ctx.input.motifs?.get(m.motif);
    const keep = (m.opacity ?? 1) * (m.repeat?.opacity ?? 1);
    const pitch = Math.max(2, m.repeat ? lenMm(m.repeat.gap, p.rect.w) : 2);
    const load = data ? patternLoad(data, pitch) : undefined;
    const light = motifLight(data, keep, palette);
    motifs.push({
      id: m.id,
      repeat: Boolean(m.repeat),
      measurable: Boolean(data),
      keep,
      lineMm: load?.line ?? 0,
      filled: load?.filled ?? false,
      coverage: load?.coverage ?? 0,
      ...(light === undefined ? {} : { l: light }),
    });
  }
  const problems = groundProblems({
    ground: s.ground,
    symbology: s.symbology,
    dotsPerModule: Math.round(module / DOT_MM),
    fills,
    motifs,
    others,
    faceL: lightness(palette.bg),
  });
  return unproven ? ['ground none is not proven on a printed card yet', ...problems] : problems;
}
