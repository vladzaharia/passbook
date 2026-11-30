/** `stack`: slots placed in sequence from the top or bottom; on collision the highest `drop` goes (01 2.6). */
import type { Placed } from './frames.ts';
import type { Draw, Drawn, FaceCtx } from './layout-types.ts';
import type { SceneItem } from './scene.ts';
import type { Slot, SlotOf } from './schema-slots.ts';

interface Member {
  drawn: Drawn;
  drop: number;
}

/** A stack member measured at the stack's width and from its top. */
function measure(ctx: FaceCtx, stack: Placed, member: Placed, draw: Draw): Drawn | undefined {
  const slot: Slot = member.slot.type === 'text' ? { ...member.slot, valign: 'top' } : member.slot;
  const rect = { ...stack.rect, h: Math.min(member.rect.h, stack.rect.h) };
  return draw(ctx, { ...member, slot, rect });
}

const total = (ms: Member[], gap: number) =>
  ms.reduce((a, m) => a + m.drawn.h, 0) + gap * Math.max(0, ms.length - 1);

export const stackDraw =
  (draw: Draw): Draw =>
  (ctx, p) => {
    const s = p.slot as SlotOf<'stack'>;
    const gap = s.gap ?? 0;
    let members: Member[] = [];
    for (const item of s.items) {
      const member = ctx.slots.get(item.slot);
      if (!member) continue;
      const drawn = measure(ctx, p, member, draw);
      if (drawn && drawn.items.length + (drawn.top?.length ?? 0) > 0)
        members.push({ drawn, drop: item.drop ?? 0 });
    }
    while (members.length > 0 && total(members, gap) > p.rect.h + 1e-6) {
      const most = Math.max(...members.map((m) => m.drop));
      const victim = most > 0 ? members.findLast((m) => m.drop === most) : members.at(-1);
      members = members.filter((m) => m !== victim);
    }
    if (members.length === 0) return undefined;
    let y = s.from === 'top' ? p.rect.y : p.rect.y + p.rect.h - total(members, gap);
    const items: SceneItem[] = [];
    const top: SceneItem[] = [];
    for (const m of members) {
      const dy = y - p.rect.y;
      items.push({ type: 'group', x: 0, y: dy, items: m.drawn.items });
      if (m.drawn.top?.length) top.push({ type: 'group', x: 0, y: dy, items: m.drawn.top });
      y += m.drawn.h + gap;
    }
    return { items, h: total(members, gap), ...(top.length ? { top } : {}) };
  };
