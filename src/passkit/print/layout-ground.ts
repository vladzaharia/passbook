/** The draw-time half of the ground rule: the facts of a laid-out face, fed to `groundProblems`. */

import { lightness } from '../template/paper-ink.ts';
import { inset, inside, lenMm, overlaps, type Rect } from './box.ts';
import { patternLoad } from './check-ground.ts';
import { DOT_MM } from './check-types.ts';
import type { Placed } from './frames.ts';
import { GROUND_MONO_OUTLINE_MM, groundProblems, type MotifFact } from './ground-rule.ts';
import type { FaceCtx } from './layout-types.ts';
import { mix } from './palette.ts';
import type { SlotOf } from './schema-slots.ts';

/** Why the ground of this code cannot be drawn on the laid-out face; empty when it can. */
export function groundIssuesAt(ctx: FaceCtx, code: Placed, tile: Rect, module: number): string[] {
  const s = code.slot as SlotOf<'code'>;
  if (!s.ground || s.ground === 'plate') return [];
  const held = inset(tile, -GROUND_MONO_OUTLINE_MM);
  const { palette } = ctx;
  const under = [...ctx.slots.values()].filter((p) => p !== code && overlaps(p.rect, tile));
  const fills = under.flatMap((p) => {
    const f = p.slot;
    if (f.type !== 'fill') return [];
    const roles = [f.role, ...(f.gradient ? [f.gradient.to] : [])];
    return [
      {
        id: f.id,
        plain: f.role === 'paper' && !f.gradient,
        holds: Boolean(f.bleed) || inside(held, p.rect),
        covers: inside(tile, p.rect),
        l: Math.min(...roles.map((r) => lightness(palette[r]))),
      },
    ];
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
    const roles = data ? data.paths.flatMap((q) => [palette[q.role], palette.accent]) : [];
    motifs.push({
      id: m.id,
      repeat: Boolean(m.repeat),
      measurable: Boolean(data),
      keep,
      lineMm: load?.line ?? 0,
      coverage: load?.coverage ?? 0,
      l: roles.length
        ? Math.min(...roles.map((c) => lightness(mix(c, palette.paper, keep))))
        : undefined,
    });
  }
  return groundProblems({
    ground: s.ground,
    symbology: s.symbology,
    dotsPerModule: Math.round(module / DOT_MM),
    fills,
    motifs,
    others,
    faceL: lightness(palette.bg),
  });
}
