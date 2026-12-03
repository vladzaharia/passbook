import type { BlockLists } from '@/passkit/print/blocks/schema.ts';
import type { FitEvent } from '@/passkit/print/blocks/types.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';

export interface FitNote {
  block: string;
  text: string;
  badge?: string;
  tone: 'warning' | 'danger';
}

/** What a block ended as: a block left out says only that, and a chain of moves says its last. */
function settled(events: readonly FitEvent[]): FitEvent[] {
  const out = new Set(events.filter((e) => e.event === 'dropped').map((e) => e.block));
  const last = new Map<string, FitEvent>();
  for (const e of events) if (e.event === 'moved') last.set(e.block, e);
  return events.filter((e) =>
    out.has(e.block) ? e.event === 'dropped' : e.event !== 'moved' || last.get(e.block) === e,
  );
}

/** `blocks` lets a region the design does not map reach each of its blocks, as the left-out list does. */
export function fitNotes(events: readonly FitEvent[], blocks?: BlockLists): FitNote[] {
  const each = events.flatMap((e): FitEvent[] =>
    e.event === 'unmapped' && e.region
      ? (blocks?.[e.region as keyof BlockLists] ?? []).map((b) => ({
          ...e,
          event: 'dropped' as const,
          block: b.id,
        }))
      : [e],
  );
  return settled(each).map((e) => ({
    block: e.block,
    text: COPY.fit[e.event],
    badge: COPY.fitBadge[e.event],
    tone: 'warning',
  }));
}
